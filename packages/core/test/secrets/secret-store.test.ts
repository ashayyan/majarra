import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { DatabaseSync } from 'node:sqlite';
import { openDatabase, runMigrations } from '../../src/store/index.js';
import { SecretStore, SecretStoreError, type SecretCipher } from '../../src/secrets/secret-store.js';

const SECRET = 'sk-ant-api03-PLAINTEXT-must-not-be-stored';

/** Reversible stand-in for safeStorage: XOR with a fixed byte plus a header, so plaintext never survives. */
function fakeCipher(available = true): SecretCipher & { calls: number } {
  const c = {
    calls: 0,
    isAvailable: () => available,
    encrypt(plain: string): Buffer {
      c.calls += 1;
      const raw = Buffer.from(plain, 'utf8');
      return Buffer.concat([Buffer.from('v10'), Buffer.from(raw.map((b) => b ^ 0x5a))]);
    },
    decrypt(blob: Buffer): string {
      if (blob.subarray(0, 3).toString() !== 'v10') throw new Error('bad blob');
      return Buffer.from(blob.subarray(3).map((b) => b ^ 0x5a)).toString('utf8');
    },
  };
  return c;
}

let db: DatabaseSync;
beforeEach(() => {
  db = openDatabase(':memory:');
  runMigrations(db);
});
afterEach(() => db.close());

function codeOf(fn: () => unknown): string | undefined {
  try {
    fn();
  } catch (error) {
    return error instanceof SecretStoreError ? error.code : `not a SecretStoreError: ${String(error)}`;
  }
  return undefined;
}

describe('SecretStore (P0-B5)', () => {
  it('round-trips put and get through the cipher', () => {
    const store = new SecretStore({ db, cipher: fakeCipher() });
    store.put('openai', SECRET);
    expect(store.get('openai')).toBe(SECRET);
    store.put('arabic', 'مفتاح سري');
    expect(store.get('arabic')).toBe('مفتاح سري');
  });

  it('put replaces an existing value under the same label', () => {
    const store = new SecretStore({ db, cipher: fakeCipher() });
    store.put('openai', 'first');
    store.put('openai', 'second');
    expect(store.get('openai')).toBe('second');
    expect(store.list()).toEqual(['openai']);
  });

  it('has, list and delete work by label', () => {
    const store = new SecretStore({ db, cipher: fakeCipher() });
    expect(store.has('b')).toBe(false);
    expect(store.get('b')).toBeNull();
    store.put('b', 'x');
    store.put('a', 'y');
    expect(store.has('b')).toBe(true);
    expect(store.list()).toEqual(['a', 'b']);
    expect(store.delete('b')).toBe(true);
    expect(store.delete('b')).toBe(false);
    expect(store.has('b')).toBe(false);
    expect(store.list()).toEqual(['a']);
  });

  it('keeps only ciphertext in the vault row', () => {
    const store = new SecretStore({ db, cipher: fakeCipher() });
    store.put('openai', SECRET);
    const rows = db.prepare('SELECT * FROM vault').all() as Record<string, unknown>[];
    expect(rows).toHaveLength(1);
    const row = rows[0] as Record<string, unknown>;
    const blob = row.ciphertext as Uint8Array;
    expect(blob).toBeInstanceOf(Uint8Array);
    expect(Buffer.from(blob).equals(Buffer.from(SECRET))).toBe(false);
    expect(Buffer.from(blob).includes(Buffer.from(SECRET))).toBe(false);
    // No other column of vault or vault_index holds the plaintext either.
    const everything = JSON.stringify([
      ...db.prepare('SELECT * FROM vault').all(),
      ...db.prepare('SELECT * FROM vault_index').all(),
    ], (_k, v: unknown) => (v instanceof Uint8Array ? Buffer.from(v).toString('latin1') : v));
    expect(everything).not.toContain(SECRET);
    expect(db.prepare('SELECT label, kind FROM vault_index').all()).toEqual([{ label: 'openai', kind: 'api_key' }]);
  });

  it('refuses to store when encryption is unavailable, and writes nothing', () => {
    const cipher = fakeCipher(false);
    const store = new SecretStore({ db, cipher });
    expect(codeOf(() => store.put('openai', SECRET))).toBe('SECRET_STORE_UNAVAILABLE');
    expect(cipher.calls).toBe(0);
    expect(db.prepare('SELECT COUNT(*) AS n FROM vault').get()).toEqual({ n: 0 });
    expect(store.isAvailable()).toBe(false);
  });

  it('refuses to read a value when encryption is unavailable', () => {
    new SecretStore({ db, cipher: fakeCipher() }).put('openai', SECRET);
    const locked = new SecretStore({ db, cipher: fakeCipher(false) });
    expect(codeOf(() => locked.get('openai'))).toBe('SECRET_STORE_UNAVAILABLE');
    // Labels are not secret: listing still works.
    expect(locked.list()).toEqual(['openai']);
  });

  it.each(['', 'A', 'a b', '../etc', 'a'.repeat(65), 'مفتاح'])('rejects label %j', (label) => {
    const store = new SecretStore({ db, cipher: fakeCipher() });
    expect(codeOf(() => store.put(label, 'x'))).toBe('INVALID_LABEL');
    expect(codeOf(() => store.get(label))).toBe('INVALID_LABEL');
    expect(codeOf(() => store.has(label))).toBe('INVALID_LABEL');
    expect(codeOf(() => store.delete(label))).toBe('INVALID_LABEL');
  });

  it('rejects an empty or oversized value', () => {
    const store = new SecretStore({ db, cipher: fakeCipher() });
    expect(codeOf(() => store.put('k', ''))).toBe('INVALID_VALUE');
    expect(codeOf(() => store.put('k', 'x'.repeat(8193)))).toBe('INVALID_VALUE');
    expect(codeOf(() => store.put('k', 'ب'.repeat(4097)))).toBe('INVALID_VALUE');
    expect(codeOf(() => store.put('k', 'x'.repeat(8192)))).toBeUndefined();
  });

  it('never puts the value in an error message', () => {
    const store = new SecretStore({ db, cipher: fakeCipher() });
    const big = `${SECRET}${'x'.repeat(9000)}`;
    for (const fn of [() => store.put('k', big), () => store.put('BAD', SECRET)]) {
      try {
        fn();
      } catch (error) {
        expect(String(error)).not.toContain(SECRET);
        expect(JSON.stringify(error)).not.toContain(SECRET);
      }
    }
  });

  it('reports a blob it cannot decrypt as DECRYPT_FAILED, without the cause text', () => {
    const store = new SecretStore({ db, cipher: fakeCipher() });
    store.put('openai', SECRET);
    db.prepare('UPDATE vault SET ciphertext = ?').run(Buffer.from('garbage'));
    expect(codeOf(() => store.get('openai'))).toBe('DECRYPT_FAILED');
  });

  it('wraps a cipher that throws on encrypt as ENCRYPT_FAILED and writes nothing', () => {
    const cipher: SecretCipher = {
      isAvailable: () => true,
      encrypt: () => {
        throw new Error(`boom ${SECRET}`);
      },
      decrypt: () => '',
    };
    const store = new SecretStore({ db, cipher });
    try {
      store.put('openai', SECRET);
      expect.unreachable();
    } catch (error) {
      expect((error as SecretStoreError).code).toBe('ENCRYPT_FAILED');
      expect(String(error)).not.toContain(SECRET);
      expect((error as Error).cause).toBeUndefined();
    }
    expect(store.has('openai')).toBe(false);
  });
  it('knownValues (P4-B3) lists the current values for redaction, kept in step with put and delete', () => {
    const cipher = fakeCipher();
    new SecretStore({ db, cipher }).put('first', 'first-value');
    const decrypt = vi.spyOn(cipher, 'decrypt');
    const store = new SecretStore({ db, cipher });
    expect(store.knownValues()).toEqual(['first-value']);
    store.put('openai', SECRET);
    store.put('openai', `${SECRET}-2`);
    expect([...store.knownValues()].sort()).toEqual(['first-value', `${SECRET}-2`]);
    store.delete('first');
    expect(store.knownValues()).toEqual([`${SECRET}-2`]);
    // Loaded once, then kept up to date in memory: no decrypt per call.
    expect(decrypt).toHaveBeenCalledTimes(1);
  });

  it('knownValues is empty, never throwing, when encryption is unavailable or a blob is bad', () => {
    new SecretStore({ db, cipher: fakeCipher() }).put('openai', SECRET);
    expect(new SecretStore({ db, cipher: fakeCipher(false) }).knownValues()).toEqual([]);
    new SecretStore({ db, cipher: fakeCipher() }).put('other', 'other-value');
    db.prepare("UPDATE vault SET ciphertext = ? WHERE id = (SELECT id FROM vault_index WHERE label = 'openai')").run(
      Buffer.from('garbage'),
    );
    expect(new SecretStore({ db, cipher: fakeCipher() }).knownValues()).toEqual(['other-value']);
  });
});
