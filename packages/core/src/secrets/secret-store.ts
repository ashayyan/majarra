import { randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { MAX_SECRET_VALUE_BYTES, isSecretLabel, utf8Length } from '@majarra/shared';

/** What decrypting gives back: the value, and whether the OS asks for it to be encrypted again. */
export interface DecryptedSecret {
  readonly value: string;
  /** The OS key was rotated, or a stronger one is there: write the value again with a fresh blob. */
  readonly shouldReEncrypt: boolean;
}

/**
 * OS-backed encryption, injected so core stays free of Electron. Main supplies one over
 * Electron's async safeStorage (DPAPI on Windows, Keychain on macOS); tests use a fake.
 * `isAvailable()` false means no real encryption exists right now, and the store then refuses
 * to write or read values.
 */
export interface SecretCipher {
  isAvailable(): Promise<boolean>;
  encrypt(plain: string): Promise<Buffer>;
  decrypt(blob: Buffer): Promise<DecryptedSecret>;
}

export type SecretStoreErrorCode =
  | 'SECRET_STORE_UNAVAILABLE'
  | 'INVALID_LABEL'
  | 'INVALID_VALUE'
  | 'ENCRYPT_FAILED'
  | 'DECRYPT_FAILED';

const MESSAGES: Record<SecretStoreErrorCode, string> = {
  SECRET_STORE_UNAVAILABLE: 'OS encryption is not available, so secrets cannot be stored or read',
  INVALID_LABEL: 'Secret label is not valid',
  INVALID_VALUE: `Secret value must be 1 to ${MAX_SECRET_VALUE_BYTES} bytes`,
  ENCRYPT_FAILED: 'Encrypting the secret failed',
  DECRYPT_FAILED: 'Decrypting the secret failed',
};

/** Carries a code and a fixed message only: never a label's value, never the cipher's own error. */
export class SecretStoreError extends Error {
  constructor(readonly code: SecretStoreErrorCode) {
    super(MESSAGES[code]);
    this.name = 'SecretStoreError';
  }
}

export interface SecretStoreOptions {
  db: DatabaseSync;
  cipher: SecretCipher;
  now?: () => Date;
}

/**
 * Secret store (P0-B5): API keys and, later, site logins by label. The vault row holds
 * ciphertext only. `get` is for main and core (engines); no IPC channel exposes it.
 * Subscription tokens never come here: they stay inside the provider CLIs (AC5).
 *
 * The OS cipher is asynchronous, so `open()` decrypts every value once at start and keeps them
 * in memory (they were already kept there for redaction). Reads then stay synchronous; `put`
 * waits for the cipher. Until `open()` finds OS encryption, the store refuses to read or write.
 */
export class SecretStore {
  readonly #db: DatabaseSync;
  readonly #cipher: SecretCipher;
  readonly #now: () => Date;
  /** label → value, read by open() and kept in step with put and delete. Null until encryption is found. */
  #values: Map<string, string> | null = null;
  /** Labels whose blob did not decrypt at open(). */
  #unreadable = new Set<string>();
  #opening: Promise<boolean> | null = null;
  /** The newest write or delete per label, so the last call wins even when encryption finishes out of order. */
  readonly #latest = new Map<string, number>();
  #tick = 0;

  constructor(options: SecretStoreOptions) {
    this.#db = options.db;
    this.#cipher = options.cipher;
    this.#now = options.now ?? (() => new Date());
  }

  /** True once open() found OS encryption. */
  isAvailable(): boolean {
    return this.#values !== null;
  }

  /**
   * Checks for OS encryption and decrypts every stored value once. A value the OS asks to have
   * encrypted again is written back with a fresh blob. Safe to call again: false (no encryption)
   * tries again, true does nothing.
   */
  open(): Promise<boolean> {
    if (this.#values !== null) return Promise.resolve(true);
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
    const rows = this.#db
      .prepare('SELECT i.label AS label, v.ciphertext AS ciphertext FROM vault v JOIN vault_index i ON i.id = v.id')
      .all() as { label: string; ciphertext: Uint8Array }[];
    const values = new Map<string, string>();
    const unreadable = new Set<string>();
    const stale: { label: string; value: string; ticket: number | undefined }[] = [];
    for (const row of rows) {
      const ticket = this.#latest.get(row.label);
      try {
        const out = await this.#cipher.decrypt(Buffer.from(row.ciphertext));
        if (typeof out.value !== 'string') throw new Error('bad value');
        values.set(row.label, out.value);
        if (out.shouldReEncrypt === true) stale.push({ label: row.label, value: out.value, ticket });
      } catch {
        unreadable.add(row.label);
      }
    }
    this.#values = values;
    this.#unreadable = unreadable;
    for (const { label, value, ticket } of stale) {
      let blob: Buffer;
      try {
        blob = await this.#encrypt(value);
      } catch {
        continue; // The old blob still reads; try again next start.
      }
      // A put or delete since we read it wins.
      if (this.#latest.get(label) !== ticket || this.#values.get(label) !== value) continue;
      try {
        this.#write(label, blob);
      } catch {
        // Kept as it was.
      }
    }
    return true;
  }

  /** Save or replace the value under `label`. Refuses when OS encryption is unavailable. */
  async put(label: string, value: string): Promise<void> {
    checkLabel(label);
    if (typeof value !== 'string' || value.length === 0 || value.length > MAX_SECRET_VALUE_BYTES) {
      throw new SecretStoreError('INVALID_VALUE');
    }
    if (utf8Length(value) > MAX_SECRET_VALUE_BYTES) throw new SecretStoreError('INVALID_VALUE');
    if (this.#values === null) throw new SecretStoreError('SECRET_STORE_UNAVAILABLE');

    const ticket = ++this.#tick;
    this.#latest.set(label, ticket);
    const blob = await this.#encrypt(value);
    // A later put or delete of this label already ran: it wins.
    if (this.#latest.get(label) !== ticket) return;
    this.#write(label, blob);
    this.#values?.set(label, value);
    this.#unreadable.delete(label);
  }

  async #encrypt(value: string): Promise<Buffer> {
    let blob: Buffer;
    try {
      blob = await this.#cipher.encrypt(value);
    } catch {
      throw new SecretStoreError('ENCRYPT_FAILED');
    }
    if (!(blob instanceof Uint8Array) || blob.byteLength === 0) throw new SecretStoreError('ENCRYPT_FAILED');
    return blob;
  }

  #write(label: string, blob: Buffer): void {
    const at = this.#now().toISOString();
    this.#db.exec('BEGIN IMMEDIATE;');
    try {
      const existing = this.#db.prepare('SELECT id FROM vault_index WHERE label = ?').get(label) as
        | { id: string }
        | undefined;
      const id = existing?.id ?? randomUUID();
      if (!existing) {
        this.#db
          .prepare("INSERT INTO vault_index (id, label, kind, created_at) VALUES (?, ?, 'api_key', ?)")
          .run(id, label, at);
      }
      this.#db
        .prepare(
          'INSERT INTO vault (id, ciphertext, updated_at) VALUES (?, ?, ?) ' +
            'ON CONFLICT(id) DO UPDATE SET ciphertext = excluded.ciphertext, updated_at = excluded.updated_at',
        )
        .run(id, blob, at);
      this.#db.exec('COMMIT;');
    } catch (error) {
      this.#db.exec('ROLLBACK;');
      throw error;
    }
  }

  /** The decrypted value, or null when no secret has this label. Main and core only. */
  get(label: string): string | null {
    checkLabel(label);
    if (!this.has(label)) return null;
    if (this.#values === null) throw new SecretStoreError('SECRET_STORE_UNAVAILABLE');
    const value = this.#values.get(label);
    if (value === undefined) throw new SecretStoreError('DECRYPT_FAILED');
    return value;
  }

  has(label: string): boolean {
    checkLabel(label);
    return (
      this.#db
        .prepare('SELECT 1 FROM vault v JOIN vault_index i ON i.id = v.id WHERE i.label = ?')
        .get(label) !== undefined
    );
  }

  /** Removes the label and its ciphertext. False when there was nothing to delete. */
  delete(label: string): boolean {
    checkLabel(label);
    const deleted = Number(this.#db.prepare('DELETE FROM vault_index WHERE label = ?').run(label).changes) > 0;
    this.#latest.set(label, ++this.#tick);
    this.#values?.delete(label);
    this.#unreadable.delete(label);
    return deleted;
  }

  /**
   * Every stored value, for redaction only (P4-B3: tool inputs, logs and the audit log mask them).
   * Main and core only, never a channel. Read by open(), then kept in step with put and delete.
   * Never throws: before open() finds encryption it is empty, and a value that failed to decrypt
   * is left out.
   */
  knownValues(): string[] {
    return this.#values === null ? [] : [...this.#values.values()];
  }

  /** Labels that have a stored value, sorted. Never values. */
  list(): string[] {
    const rows = this.#db
      .prepare('SELECT i.label AS label FROM vault_index i JOIN vault v ON v.id = i.id ORDER BY i.label')
      .all() as { label: string }[];
    return rows.map((r) => r.label);
  }
}

function checkLabel(label: string): void {
  if (!isSecretLabel(label)) throw new SecretStoreError('INVALID_LABEL');
}
