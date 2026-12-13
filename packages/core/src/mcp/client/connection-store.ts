import { randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import type { SecretCipher } from '../../secrets/secret-store.js';
import { McpError } from './mcp-errors.js';
import {
  refreshTokens,
  tokenExpired,
  type AuthServerMetadata,
  type OAuthClient,
  type OAuthDeps,
  type OAuthTokens,
  type SignInResult,
} from './mcp-oauth.js';

/**
 * P6-B2: where connector sign-ins live. A connection row holds only what is safe to show and to
 * log; the tokens and any client secret sit in `connection_secret` as one blob encrypted with the
 * OS (the same cipher as the vault). Nothing here returns a token except `authorization()`, which
 * main hands to the MCP client for each request; no IPC channel reaches it. `knownValues()` feeds
 * the redactor so a token that shows up in a tool result, a log line or the audit log is masked.
 *
 * The OS cipher is asynchronous, so `open()` decrypts every sign-in once at start and keeps it in
 * memory (they were already kept there for redaction). Until `open()` finds OS encryption, the
 * store reads and keeps nothing.
 */

export type ConnectionStatus = 'connected' | 'needs_sign_in';

/** What the renderer may see. No token, no secret, no client secret. */
export interface ConnectionInfo {
  readonly id: string;
  readonly name: string;
  readonly serverUrl: string;
  readonly status: ConnectionStatus;
  readonly scope: string | null;
  /** When the access token ends, ms since the epoch; null when the server gave no end. */
  readonly expiresAt: number | null;
  readonly connectedAt: string;
}

export type ConnectionStoreErrorCode = 'UNAVAILABLE' | 'ENCRYPT_FAILED' | 'DECRYPT_FAILED' | 'NOT_FOUND' | 'INVALID';

const MESSAGES: Record<ConnectionStoreErrorCode, string> = {
  UNAVAILABLE: 'OS encryption is not available, so a sign-in cannot be kept',
  ENCRYPT_FAILED: 'Encrypting the sign-in failed',
  DECRYPT_FAILED: 'Reading the sign-in failed',
  NOT_FOUND: 'No such connection',
  INVALID: 'The connection details are not valid',
};

/** A code and a fixed message only: never a token, never the cipher's own error. */
export class ConnectionStoreError extends Error {
  constructor(readonly code: ConnectionStoreErrorCode) {
    super(MESSAGES[code]);
    this.name = 'ConnectionStoreError';
  }
}

interface Secret {
  readonly accessToken: string;
  readonly refreshToken?: string;
  readonly clientSecret?: string;
}

interface Row {
  id: string;
  server_url: string;
  name: string;
  resource: string;
  auth_server_json: string;
  client_id: string;
  scope: string | null;
  expires_at: number | null;
  status: string;
  created_at: string;
  updated_at: string;
}

export interface ConnectionStoreOptions {
  readonly db: DatabaseSync;
  readonly cipher: SecretCipher;
  /** For token refresh; tests pass a stub fetch and clock. */
  readonly oauth?: OAuthDeps;
  readonly now?: () => Date;
}

const NAME_MAX = 100;
/** How long a revocation at the server may take before the sign-in is forgotten without it. */
const REVOKE_TIMEOUT_MS = 10_000;

const isHttps = (raw: string): boolean => {
  try {
    const url = new URL(raw);
    return url.protocol === 'https:' && url.username === '' && url.password === '';
  } catch {
    return false;
  }
};

export class ConnectionStore {
  readonly #db: DatabaseSync;
  readonly #cipher: SecretCipher;
  readonly #oauth: OAuthDeps;
  readonly #now: () => Date;
  /** One refresh at a time per connection: parallel requests share it, and a rotated refresh token is used once. */
  readonly #refreshing = new Map<string, Promise<string | null>>();
  /** id → the current secret, read by open() and kept in step with every write. Null until encryption is found. */
  #secrets: Map<string, Secret> | null = null;
  /** Connections whose blob did not decrypt at open(). */
  #unreadable = new Set<string>();
  /** Every secret to mask, old tokens after a refresh included. */
  readonly #known = new Map<string, Secret>();
  #opening: Promise<boolean> | null = null;

  constructor(options: ConnectionStoreOptions) {
    this.#db = options.db;
    this.#cipher = options.cipher;
    this.#oauth = options.oauth ?? {};
    this.#now = options.now ?? (() => new Date());
  }

  /** True once open() found OS encryption. */
  isAvailable(): boolean {
    return this.#secrets !== null;
  }

  /**
   * Checks for OS encryption and decrypts every sign-in once. A blob the OS asks to have encrypted
   * again is written back fresh. Safe to call again: false (no encryption) tries again.
   */
  open(): Promise<boolean> {
    if (this.#secrets !== null) return Promise.resolve(true);
    this.#opening ??= this.#load().finally(() => {
      this.#opening = null;
    });
    return this.#opening;
  }

  async #load(): Promise<boolean> {
    let available: boolean;
    try {
      available = (await this.#cipher.isAvailable()) === true;
    } catch {
      available = false;
    }
    if (!available) return false;
    const rows = this.#db.prepare('SELECT connection_id AS id, ciphertext FROM connection_secret').all() as { id: string; ciphertext: Uint8Array }[];
    const secrets = new Map<string, Secret>();
    const unreadable = new Set<string>();
    const stale: { id: string; secret: Secret }[] = [];
    for (const row of rows) {
      try {
        const out = await this.#cipher.decrypt(Buffer.from(row.ciphertext));
        const secret = parseSecret(out.value);
        secrets.set(row.id, secret);
        if (out.shouldReEncrypt === true) stale.push({ id: row.id, secret });
      } catch {
        unreadable.add(row.id);
      }
    }
    this.#secrets = secrets;
    this.#unreadable = unreadable;
    for (const [id, secret] of secrets) this.#known.set(id, secret);
    for (const { id, secret } of stale) {
      let blob: Buffer;
      try {
        blob = await this.#encrypt(secret);
      } catch {
        continue; // The old blob still reads; try again next start.
      }
      // Signed in again, refreshed or revoked since we read it: that write wins.
      if (this.#secrets.get(id) !== secret) continue;
      try {
        this.#writeSecret(id, blob, this.#now().toISOString());
      } catch {
        // Kept as it was.
      }
    }
    return true;
  }

  /** Keeps a finished sign-in. A server connected before is signed in again in place (same id). */
  async save(input: { serverUrl: string; name: string; result: SignInResult }): Promise<ConnectionInfo> {
    const name = input.name.trim().slice(0, NAME_MAX);
    const { discovery, client, tokens } = input.result;
    if (name.length === 0 || input.serverUrl.length === 0 || input.serverUrl.length > 2000) throw new ConnectionStoreError('INVALID');
    const secret: Secret = {
      accessToken: tokens.accessToken,
      ...(tokens.refreshToken !== undefined && { refreshToken: tokens.refreshToken }),
      ...(client.clientSecret !== undefined && { clientSecret: client.clientSecret }),
    };
    const blob = await this.#encrypt(secret);
    const at = this.#now().toISOString();
    const authServer = JSON.stringify(discovery.authServer);
    this.#db.exec('BEGIN IMMEDIATE;');
    let id: string;
    try {
      const existing = this.#db.prepare('SELECT id FROM connection WHERE server_url = ?').get(input.serverUrl) as { id: string } | undefined;
      id = existing?.id ?? randomUUID();
      this.#db
        .prepare(
          `INSERT INTO connection (id, server_url, name, resource, auth_server_json, client_id, scope, expires_at, status, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'connected', ?, ?)
           ON CONFLICT(id) DO UPDATE SET name = excluded.name, resource = excluded.resource, auth_server_json = excluded.auth_server_json,
             client_id = excluded.client_id, scope = excluded.scope, expires_at = excluded.expires_at, status = 'connected', updated_at = excluded.updated_at`,
        )
        .run(id, input.serverUrl, name, discovery.resource, authServer, client.clientId, tokens.scope ?? null, tokens.expiresAt ?? null, at, at);
      this.#writeSecret(id, blob, at);
      this.#db.exec('COMMIT;');
    } catch (error) {
      this.#db.exec('ROLLBACK;');
      throw error;
    }
    this.#secrets?.set(id, secret);
    this.#unreadable.delete(id);
    this.#known.set(id, secret);
    return this.get(id) as ConnectionInfo;
  }

  list(): ConnectionInfo[] {
    return (this.#db.prepare('SELECT * FROM connection ORDER BY name COLLATE NOCASE, created_at').all() as unknown as Row[]).map(toInfo);
  }

  get(id: string): ConnectionInfo | null {
    const row = this.#row(id);
    return row ? toInfo(row) : null;
  }

  /** The connection for this server, if there is one. */
  findByServer(serverUrl: string): ConnectionInfo | null {
    const row = this.#db.prepare('SELECT * FROM connection WHERE server_url = ?').get(serverUrl) as Row | undefined;
    return row ? toInfo(row) : null;
  }

  /** The client registered with this server's authorization server, to sign in again without registering anew. */
  client(id: string): OAuthClient | null {
    const row = this.#row(id);
    if (!row) return null;
    const secret = this.#readSecret(id);
    return { clientId: row.client_id, ...(secret?.clientSecret !== undefined && { clientSecret: secret.clientSecret }) };
  }

  /**
   * The Authorization header for this connection's next request ("Bearer …"), refreshing the
   * access token first when it has ended. Null when the person has to sign in again: no token, or
   * the refresh token is dead (the connection then shows `needs_sign_in`). Main and core only.
   */
  async authorization(id: string): Promise<string | null> {
    const row = this.#row(id);
    if (!row || row.status !== 'connected') return null;
    const secret = this.#readSecret(id);
    if (!secret) return this.#needsSignIn(id);
    const tokens: OAuthTokens = { accessToken: secret.accessToken, tokenType: 'Bearer', ...(row.expires_at !== null && { expiresAt: row.expires_at }) };
    const now = (this.#oauth.now ?? Date.now)();
    if (!tokenExpired(tokens, now)) return `Bearer ${secret.accessToken}`;
    if (secret.refreshToken === undefined) return this.#needsSignIn(id);
    const running = this.#refreshing.get(id);
    if (running) return running;
    const refresh = this.#refresh(row, secret).finally(() => this.#refreshing.delete(id));
    this.#refreshing.set(id, refresh);
    return refresh;
  }

  /** The server answered 401 to a token it gave: the person has to sign in again. */
  markNeedsSignIn(id: string): void {
    this.#needsSignIn(id);
  }

  /** Forgets this connection and its tokens. False when there was none. */
  revoke(id: string): boolean {
    const deleted = Number(this.#db.prepare('DELETE FROM connection WHERE id = ?').run(id).changes) > 0;
    this.#secrets?.delete(id);
    this.#unreadable.delete(id);
    this.#known.delete(id);
    return deleted;
  }

  /**
   * RFC 7009: tells the server to end this sign-in (the refresh token when there is one, which at
   * Google ends the whole grant), then forgets it here whatever the server answers. The token goes
   * to `revocationEndpoint` only, in the body, and only over https. P6-B5.
   */
  async revokeAtServer(id: string, revocationEndpoint: string): Promise<{ revoked: boolean; atServer: boolean }> {
    if (!this.#row(id)) return { revoked: false, atServer: false };
    let secret: Secret | null;
    try {
      secret = this.#readSecret(id);
    } catch {
      secret = null;
    }
    let atServer = false;
    const token = secret?.refreshToken ?? secret?.accessToken;
    if (token !== undefined && isHttps(revocationEndpoint)) {
      const doFetch = this.#oauth.fetch ?? globalThis.fetch.bind(globalThis);
      try {
        const response = await doFetch(revocationEndpoint, {
          method: 'POST',
          headers: { 'content-type': 'application/x-www-form-urlencoded' },
          body: new URLSearchParams({ token }).toString(),
          redirect: 'error',
          signal: AbortSignal.timeout(REVOKE_TIMEOUT_MS),
        });
        await response.body?.cancel().catch(() => undefined);
        atServer = response.ok;
      } catch {
        // Offline or refused: the sign-in is still forgotten here.
      }
    }
    return { revoked: this.revoke(id), atServer };
  }

  /** Forgets every connection and every token. Returns how many there were. */
  revokeAll(): number {
    this.#db.exec('BEGIN IMMEDIATE;');
    let count: number;
    try {
      this.#db.prepare('DELETE FROM connection_secret').run();
      count = Number(this.#db.prepare('DELETE FROM connection').run().changes);
      this.#db.exec('COMMIT;');
    } catch (error) {
      this.#db.exec('ROLLBACK;');
      throw error;
    }
    this.#secrets?.clear();
    this.#unreadable.clear();
    this.#known.clear();
    return count;
  }

  /**
   * Every token and client secret, for redaction only. Never throws: before open() finds
   * encryption it is empty, and a blob that failed to decrypt is left out.
   */
  knownValues(): string[] {
    const values: string[] = [];
    for (const s of this.#known.values()) {
      values.push(s.accessToken);
      if (s.refreshToken !== undefined) values.push(s.refreshToken);
      if (s.clientSecret !== undefined) values.push(s.clientSecret);
    }
    return values;
  }

  async #refresh(row: Row, secret: Secret): Promise<string | null> {
    const refreshToken = secret.refreshToken as string;
    let authServer: AuthServerMetadata;
    try {
      authServer = JSON.parse(row.auth_server_json) as AuthServerMetadata;
    } catch {
      return this.#needsSignIn(row.id);
    }
    const client: OAuthClient = { clientId: row.client_id, ...(secret.clientSecret !== undefined && { clientSecret: secret.clientSecret }) };
    let tokens: OAuthTokens;
    try {
      tokens = await refreshTokens({ authServer, client, refreshToken, resource: row.resource }, this.#oauth);
    } catch (error) {
      // A dead refresh token means signing in again; anything else (offline, server down) keeps the
      // sign-in for a later try, and this request fails with that error.
      if (error instanceof McpError && error.code === 'AUTH_REQUIRED') return this.#needsSignIn(row.id);
      throw error;
    }
    const next: Secret = {
      accessToken: tokens.accessToken,
      // A server that does not rotate keeps the refresh token it gave before.
      refreshToken: tokens.refreshToken ?? refreshToken,
      ...(secret.clientSecret !== undefined && { clientSecret: secret.clientSecret }),
    };
    const blob = await this.#encrypt(next);
    // Revoked while the refresh ran: keep nothing.
    if (!this.#row(row.id)) return null;
    const at = this.#now().toISOString();
    this.#db.exec('BEGIN IMMEDIATE;');
    try {
      this.#db
        .prepare("UPDATE connection SET expires_at = ?, scope = COALESCE(?, scope), status = 'connected', updated_at = ? WHERE id = ?")
        .run(tokens.expiresAt ?? null, tokens.scope ?? null, at, row.id);
      this.#writeSecret(row.id, blob, at);
      this.#db.exec('COMMIT;');
    } catch (error) {
      this.#db.exec('ROLLBACK;');
      throw error;
    }
    // The old tokens stay masked too: they may sit in earlier output.
    this.#known.set(`${row.id}#${at}`, secret);
    this.#known.set(row.id, next);
    this.#secrets?.set(row.id, next);
    return `Bearer ${next.accessToken}`;
  }

  #needsSignIn(id: string): null {
    this.#db.prepare("UPDATE connection SET status = 'needs_sign_in', updated_at = ? WHERE id = ?").run(this.#now().toISOString(), id);
    this.#db.prepare('DELETE FROM connection_secret WHERE connection_id = ?').run(id);
    // Still masked through #known: the token may sit in earlier output.
    this.#secrets?.delete(id);
    return null;
  }

  #row(id: string): Row | undefined {
    return this.#db.prepare('SELECT * FROM connection WHERE id = ?').get(id) as Row | undefined;
  }

  #readSecret(id: string): Secret | null {
    const row = this.#db.prepare('SELECT 1 FROM connection_secret WHERE connection_id = ?').get(id);
    if (row === undefined) return null;
    if (this.#secrets === null) throw new ConnectionStoreError('UNAVAILABLE');
    const secret = this.#secrets.get(id);
    if (secret === undefined) throw new ConnectionStoreError('DECRYPT_FAILED');
    return secret;
  }

  async #encrypt(secret: Secret): Promise<Buffer> {
    if (this.#secrets === null) throw new ConnectionStoreError('UNAVAILABLE');
    let blob: Buffer;
    try {
      blob = await this.#cipher.encrypt(JSON.stringify(secret));
    } catch {
      throw new ConnectionStoreError('ENCRYPT_FAILED');
    }
    if (!(blob instanceof Uint8Array) || blob.byteLength === 0) throw new ConnectionStoreError('ENCRYPT_FAILED');
    return blob;
  }

  #writeSecret(id: string, blob: Buffer, at: string): void {
    this.#db
      .prepare(
        'INSERT INTO connection_secret (connection_id, ciphertext, updated_at) VALUES (?, ?, ?) ' +
          'ON CONFLICT(connection_id) DO UPDATE SET ciphertext = excluded.ciphertext, updated_at = excluded.updated_at',
      )
      .run(id, blob, at);
  }
}

function parseSecret(text: string): Secret {
  const raw = JSON.parse(text) as Partial<Secret>;
  if (typeof raw.accessToken !== 'string' || raw.accessToken.length === 0) throw new Error('bad secret');
  return {
    accessToken: raw.accessToken,
    ...(typeof raw.refreshToken === 'string' && { refreshToken: raw.refreshToken }),
    ...(typeof raw.clientSecret === 'string' && { clientSecret: raw.clientSecret }),
  };
}

function toInfo(row: Row): ConnectionInfo {
  return {
    id: row.id,
    name: row.name,
    serverUrl: row.server_url,
    status: row.status === 'connected' ? 'connected' : 'needs_sign_in',
    scope: row.scope,
    expiresAt: row.expires_at,
    connectedAt: row.created_at,
  };
}
