import { randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { MAX_SECRET_VALUE_BYTES, isSecretLabel, utf8Length } from '@majarra/shared';

/**
 * OS-backed encryption, injected so core stays free of Electron. Main supplies one over
 * Electron safeStorage (DPAPI on Windows); tests use a fake. `isAvailable()` false means no
 * real encryption exists right now, and the store then refuses to write or read values.
 */
export interface SecretCipher {
  isAvailable(): boolean;
  encrypt(plain: string): Buffer;
  decrypt(blob: Buffer): string;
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
 */
export class SecretStore {
  readonly #db: DatabaseSync;
  readonly #cipher: SecretCipher;
  readonly #now: () => Date;
  /** label → value, loaded on the first knownValues() call and kept in step with put/delete. */
  #known: Map<string, string> | null = null;

  constructor(options: SecretStoreOptions) {
    this.#db = options.db;
    this.#cipher = options.cipher;
    this.#now = options.now ?? (() => new Date());
  }

  isAvailable(): boolean {
    try {
      return this.#cipher.isAvailable();
    } catch {
      return false;
    }
  }

  /** Save or replace the value under `label`. Refuses when OS encryption is unavailable. */
  put(label: string, value: string): void {
    checkLabel(label);
    if (typeof value !== 'string' || value.length === 0 || value.length > MAX_SECRET_VALUE_BYTES) {
      throw new SecretStoreError('INVALID_VALUE');
    }
    if (utf8Length(value) > MAX_SECRET_VALUE_BYTES) throw new SecretStoreError('INVALID_VALUE');
    if (!this.isAvailable()) throw new SecretStoreError('SECRET_STORE_UNAVAILABLE');

    let blob: Buffer;
    try {
      blob = this.#cipher.encrypt(value);
    } catch {
      throw new SecretStoreError('ENCRYPT_FAILED');
    }
    if (!(blob instanceof Uint8Array) || blob.byteLength === 0) throw new SecretStoreError('ENCRYPT_FAILED');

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
    this.#known?.set(label, value);
  }

  /** The decrypted value, or null when no secret has this label. Main and core only. */
  get(label: string): string | null {
    checkLabel(label);
    const row = this.#db
      .prepare('SELECT v.ciphertext AS ciphertext FROM vault v JOIN vault_index i ON i.id = v.id WHERE i.label = ?')
      .get(label) as { ciphertext: Uint8Array } | undefined;
    if (!row) return null;
    if (!this.isAvailable()) throw new SecretStoreError('SECRET_STORE_UNAVAILABLE');
    try {
      return this.#cipher.decrypt(Buffer.from(row.ciphertext));
    } catch {
      throw new SecretStoreError('DECRYPT_FAILED');
    }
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
    this.#known?.delete(label);
    return deleted;
  }

  /**
   * Every stored value, for redaction only (P4-B3: tool inputs, logs and the audit log mask them).
   * Main and core only, never a channel. Decrypted once, then kept in step with put and delete.
   * Never throws: with encryption unavailable it is empty (and retried on the next call), and a
   * value that fails to decrypt is left out.
   */
  knownValues(): string[] {
    if (this.#known === null) {
      if (!this.isAvailable()) return [];
      const rows = this.#db
        .prepare('SELECT i.label AS label, v.ciphertext AS ciphertext FROM vault v JOIN vault_index i ON i.id = v.id')
        .all() as { label: string; ciphertext: Uint8Array }[];
      const known = new Map<string, string>();
      for (const row of rows) {
        try {
          known.set(row.label, this.#cipher.decrypt(Buffer.from(row.ciphertext)));
        } catch {
          // Unreadable blob: nothing to mask with.
        }
      }
      this.#known = known;
    }
    return [...this.#known.values()];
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
