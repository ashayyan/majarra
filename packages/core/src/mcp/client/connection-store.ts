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

export class ConnectionStore {
  readonly #db: DatabaseSync;
  readonly #cipher: SecretCipher;
  readonly #oauth: OAuthDeps;
  readonly #now: () => Date;
  /** One refresh at a time per connection: parallel requests share it, and a rotated refresh token is used once. */
  readonly #refreshing = new Map<string, Promise<string | null>>();
  /** id → secret, loaded on the first knownValues() call and kept in step with every write. */
  #known: Map<string, Secret> | null = null;

  constructor(options: ConnectionStoreOptions) {
    this.#db = options.db;
    this.#cipher = options.cipher;
    this.#oauth = options.oauth ?? {};
    this.#now = options.now ?? (() => new Date());
  }

  isAvailable(): boolean {
    try {
      return this.#cipher.isAvailable();
    } catch {
      return false;
    }
  }

  /** Keeps a finished sign-in. A server connected before is signed in again in place (same id). */
  save(input: { serverUrl: string; name: string; result: SignInResult }): ConnectionInfo {
    const name = input.name.trim().slice(0, NAME_MAX);
    const { discovery, client, tokens } = input.result;
    if (name.length === 0 || input.serverUrl.length === 0 || input.serverUrl.length > 2000) throw new ConnectionStoreError('INVALID');
    const secret: Secret = {
      accessToken: tokens.accessToken,
      ...(tokens.refreshToken !== undefined && { refreshToken: tokens.refreshToken }),
      ...(client.clientSecret !== undefined && { clientSecret: client.clientSecret }),
    };
    const blob = this.#encrypt(secret);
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
    this.#known?.set(id, secret);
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
    this.#known?.delete(id);
    return deleted;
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
    this.#known?.clear();
    return count;
  }

  /**
   * Every token and client secret, for redaction only. Never throws: with encryption unavailable
   * it is empty (and tried again on the next call), and a blob that fails to decrypt is left out.
   */
  knownValues(): string[] {
    if (this.#known === null) {
      if (!this.isAvailable()) return [];
      const known = new Map<string, Secret>();
      for (const row of this.#db.prepare('SELECT connection_id AS id, ciphertext FROM connection_secret').all() as { id: string; ciphertext: Uint8Array }[]) {
        try {
          known.set(row.id, parseSecret(this.#cipher.decrypt(Buffer.from(row.ciphertext))));
        } catch {
          // Unreadable blob: nothing to mask with.
        }
      }
      this.#known = known;
    }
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
    // Revoked while the refresh ran: keep nothing.
    if (!this.#row(row.id)) return null;
    const next: Secret = {
      accessToken: tokens.accessToken,
      // A server that does not rotate keeps the refresh token it gave before.
      refreshToken: tokens.refreshToken ?? refreshToken,
      ...(secret.clientSecret !== undefined && { clientSecret: secret.clientSecret }),
    };
    const at = this.#now().toISOString();
    const blob = this.#encrypt(next);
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
    if (this.#known) this.#known.set(`${row.id}#${at}`, secret);
    this.#known?.set(row.id, next);
    return `Bearer ${next.accessToken}`;
  }

  #needsSignIn(id: string): null {
    this.#db.prepare("UPDATE connection SET status = 'needs_sign_in', updated_at = ? WHERE id = ?").run(this.#now().toISOString(), id);
    this.#db.prepare('DELETE FROM connection_secret WHERE connection_id = ?').run(id);
    return null;
  }

  #row(id: string): Row | undefined {
    return this.#db.prepare('SELECT * FROM connection WHERE id = ?').get(id) as Row | undefined;
  }

  #readSecret(id: string): Secret | null {
    const row = this.#db.prepare('SELECT ciphertext FROM connection_secret WHERE connection_id = ?').get(id) as { ciphertext: Uint8Array } | undefined;
    if (!row) return null;
    if (!this.isAvailable()) throw new ConnectionStoreError('UNAVAILABLE');
    try {
      return parseSecret(this.#cipher.decrypt(Buffer.from(row.ciphertext)));
    } catch {
      throw new ConnectionStoreError('DECRYPT_FAILED');
    }
  }

  #encrypt(secret: Secret): Buffer {
    if (!this.isAvailable()) throw new ConnectionStoreError('UNAVAILABLE');
    let blob: Buffer;
    try {
      blob = this.#cipher.encrypt(JSON.stringify(secret));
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
