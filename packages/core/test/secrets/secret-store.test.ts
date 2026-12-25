import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { DatabaseSync } from 'node:sqlite';
import { openDatabase, runMigrations } from '../../src/store/index.js';
import { SecretStore, SecretStoreError, type SecretCipher } from '../../src/secrets/secret-store.js';

const SECRET = 'sk-ant-api03-PLAINTEXT-must-not-be-stored';

/**
 * Reversible stand-in for safeStorage: XOR with a fixed byte plus a header, so plaintext never
 * survives. 'v10' blobs are current; 'v09' blobs read but ask to be encrypted again.
 */
function fakeCipher(available = true): SecretCipher & { calls: number } {
  const c = {
    calls: 0,
    isAvailable: async () => available,
    async encrypt(plain: string): Promise<Buffer> {
      c.calls += 1;
      const raw = Buffer.from(plain, 'utf8');
      return Buffer.concat([Buffer.from('v10'), Buffer.from(raw.map((b) => b ^ 0x5a))]);
    },
    async decrypt(blob: Buffer) {
      const head = blob.subarray(0, 3).toString();
      if (head !== 'v10' && head !== 'v09') throw new Error('bad blob');
      return { value: Buffer.from(blob.subarray(3).map((b) => b ^ 0x5a)).toString('utf8'), shouldReEncrypt: head === 'v09' };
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

async function opened(cipher: SecretCipher = fakeCipher()): Promise<SecretStore> {
  const store = new SecretStore({ db, cipher });
  await store.open();
  return store;
}

function codeOf(fn: () => unknown): string | undefined {
  try {
    fn();
  } catch (error) {
    return error instanceof SecretStoreError ? error.code : `not a SecretStoreError: ${String(error)}`;
  }
  return undefined;
}

async function codeOfAsync(fn: () => Promise<unknown>): Promise<string | undefined> {
  try {
    await fn();
  } catch (error) {
    return error instanceof SecretStoreError ? error.code : `not a SecretStoreError: ${String(error)}`;
  }
  return undefined;
}

function blobOf(label: string): Buffer {
  const row = db
    .prepare('SELECT v.ciphertext AS c FROM vault v JOIN vault_index i ON i.id = v.id WHERE i.label = ?')
    .get(label) as { c: Uint8Array };
  return Buffer.from(row.c);
}

describe('SecretStore (P0-B5)', () => {
  it('round-trips put and get through the cipher', async () => {
    const store = await opened();
    await store.put('openai', SECRET);
    expect(store.get('openai')).toBe(SECRET);
    await store.put('accented', 'clé secrète');
    expect(store.get('accented')).toBe('clé secrète');
    // A fresh store decrypts what the first one wrote.
    expect((await opened()).get('accented')).toBe('clé secrète');
  });

  it('put replaces an existing value under the same label', async () => {
    const store = await opened();
    await store.put('openai', 'first');
    await store.put('openai', 'second');
    expect(store.get('openai')).toBe('second');
    expect(store.list()).toEqual(['openai']);
  });

  it('has, list and delete work by label', async () => {
    const store = await opened();
    expect(store.has('b')).toBe(false);
    expect(store.get('b')).toBeNull();
    await store.put('b', 'x');
    await store.put('a', 'y');
    expect(store.has('b')).toBe(true);
    expect(store.list()).toEqual(['a', 'b']);
    expect(store.delete('b')).toBe(true);
    expect(store.delete('b')).toBe(false);
    expect(store.has('b')).toBe(false);
    expect(store.get('b')).toBeNull();
    expect(store.list()).toEqual(['a']);
  });

  it('keeps only ciphertext in the vault row', async () => {
    const store = await opened();
    await store.put('openai', SECRET);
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

  it('refuses to store when encryption is unavailable, and writes nothing', async () => {
    const cipher = fakeCipher(false);
    const store = new SecretStore({ db, cipher });
    expect(await store.open()).toBe(false);
    expect(await codeOfAsync(() => store.put('openai', SECRET))).toBe('SECRET_STORE_UNAVAILABLE');
    expect(cipher.calls).toBe(0);
    expect(db.prepare('SELECT COUNT(*) AS n FROM vault').get()).toEqual({ n: 0 });
    expect(store.isAvailable()).toBe(false);
  });

  it('stays closed until open() finds encryption, and a cipher that throws counts as none', async () => {
    await (await opened()).put('openai', SECRET);
    const notYet = new SecretStore({ db, cipher: fakeCipher() });
    expect(notYet.isAvailable()).toBe(false);
    expect(codeOf(() => notYet.get('openai'))).toBe('SECRET_STORE_UNAVAILABLE');
    expect(await codeOfAsync(() => notYet.put('other', 'x'))).toBe('SECRET_STORE_UNAVAILABLE');
    expect(notYet.knownValues()).toEqual([]);

    const throwing: SecretCipher = {
      isAvailable: () => Promise.reject(new Error('keychain locked')),
      encrypt: () => Promise.reject(new Error('no')),
      decrypt: () => Promise.reject(new Error('no')),
    };
    expect(await new SecretStore({ db, cipher: throwing }).open()).toBe(false);
  });

  it('open() can be called again: no encryption tries again, and parallel calls share one read', async () => {
    await (await opened()).put('openai', SECRET);
    let available = false;
    const cipher = { ...fakeCipher(), isAvailable: async () => available };
    const decrypt = vi.spyOn(cipher, 'decrypt');
    const store = new SecretStore({ db, cipher });
    expect(await store.open()).toBe(false);
    available = true;
    expect(await Promise.all([store.open(), store.open()])).toEqual([true, true]);
    expect(await store.open()).toBe(true);
    expect(decrypt).toHaveBeenCalledTimes(1);
    expect(store.get('openai')).toBe(SECRET);
  });

  it('refuses to read a value when encryption is unavailable', async () => {
    await (await opened()).put('openai', SECRET);
    const locked = new SecretStore({ db, cipher: fakeCipher(false) });
    await locked.open();
    expect(codeOf(() => locked.get('openai'))).toBe('SECRET_STORE_UNAVAILABLE');
    // Labels are not secret: listing still works.
    expect(locked.list()).toEqual(['openai']);
  });

  it.each(['', 'A', 'a b', '../etc', 'a'.repeat(65), 'clé'])('rejects label %j', async (label) => {
    const store = await opened();
    expect(await codeOfAsync(() => store.put(label, 'x'))).toBe('INVALID_LABEL');
    expect(codeOf(() => store.get(label))).toBe('INVALID_LABEL');
    expect(codeOf(() => store.has(label))).toBe('INVALID_LABEL');
    expect(codeOf(() => store.delete(label))).toBe('INVALID_LABEL');
  });

  it('rejects an empty or oversized value', async () => {
    const store = await opened();
    expect(await codeOfAsync(() => store.put('k', ''))).toBe('INVALID_VALUE');
    expect(await codeOfAsync(() => store.put('k', 'x'.repeat(8193)))).toBe('INVALID_VALUE');
    expect(await codeOfAsync(() => store.put('k', 'é'.repeat(4097)))).toBe('INVALID_VALUE');
    expect(await codeOfAsync(() => store.put('k', 'x'.repeat(8192)))).toBeUndefined();
  });

  it('never puts the value in an error message', async () => {
    const store = await opened();
    const big = `${SECRET}${'x'.repeat(9000)}`;
    for (const fn of [() => store.put('k', big), () => store.put('BAD', SECRET)]) {
      try {
        await fn();
        expect.unreachable();
      } catch (error) {
        expect(String(error)).not.toContain(SECRET);
        expect(JSON.stringify(error)).not.toContain(SECRET);
      }
    }
  });

  it('reports a blob it could not decrypt as DECRYPT_FAILED, without the cause text', async () => {
    await (await opened()).put('openai', SECRET);
    db.prepare('UPDATE vault SET ciphertext = ?').run(Buffer.from('garbage'));
    const store = await opened();
    expect(codeOf(() => store.get('openai'))).toBe('DECRYPT_FAILED');
    // Writing it again mends it.
    await store.put('openai', 'new');
    expect(store.get('openai')).toBe('new');
  });

  it('wraps a cipher that throws on encrypt as ENCRYPT_FAILED and writes nothing', async () => {
    const cipher: SecretCipher = {
      isAvailable: async () => true,
      encrypt: () => Promise.reject(new Error(`boom ${SECRET}`)),
      decrypt: async () => ({ value: '', shouldReEncrypt: false }),
    };
    const store = await opened(cipher);
    try {
      await store.put('openai', SECRET);
      expect.unreachable();
    } catch (error) {
      expect((error as SecretStoreError).code).toBe('ENCRYPT_FAILED');
      expect(String(error)).not.toContain(SECRET);
      expect((error as Error).cause).toBeUndefined();
    }
    expect(store.has('openai')).toBe(false);
  });

  it('encrypts again a value the OS asks for, and leaves current ones alone', async () => {
    await (await opened()).put('current', 'kept');
    await (await opened()).put('old', 'rotated');
    // An old-key blob, as left by the sync API before the key rotated.
    const oldBlob = Buffer.concat([Buffer.from('v09'), blobOf('old').subarray(3)]);
    db.prepare("UPDATE vault SET ciphertext = ? WHERE id = (SELECT id FROM vault_index WHERE label = 'old')").run(oldBlob);
    const currentBefore = blobOf('current');

    const cipher = fakeCipher();
    const store = await opened(cipher);
    expect(store.get('old')).toBe('rotated');
    expect(blobOf('old').subarray(0, 3).toString()).toBe('v10');
    expect(blobOf('current').equals(currentBefore)).toBe(true);
    expect(cipher.calls).toBe(1);
  });

  it('the last put of a label wins even when encryption finishes out of order', async () => {
    const base = fakeCipher();
    const gates: Array<() => void> = [];
    const cipher: SecretCipher = {
      isAvailable: base.isAvailable,
      decrypt: base.decrypt,
      async encrypt(plain) {
        await new Promise<void>((resolve) => gates.push(resolve));
        return base.encrypt(plain);
      },
    };
    const store = await opened(cipher);
    const first = store.put('openai', 'first');
    const second = store.put('openai', 'second');
    await vi.waitFor(() => expect(gates).toHaveLength(2));
    gates[1]?.();
    await second;
    gates[0]?.();
    await first;
    expect(store.get('openai')).toBe('second');
    expect((await opened()).get('openai')).toBe('second');

    // A delete while a put is still encrypting wins too.
    const late = store.put('gone', 'value');
    await vi.waitFor(() => expect(gates).toHaveLength(3));
    store.delete('gone');
    gates[2]?.();
    await late;
    expect(store.has('gone')).toBe(false);
  });

  it('a put during the re-encrypt at open is not overwritten by it', async () => {
    await (await opened()).put('old', 'rotated');
    const oldBlob = Buffer.concat([Buffer.from('v09'), blobOf('old').subarray(3)]);
    db.prepare('UPDATE vault SET ciphertext = ?').run(oldBlob);
    const base = fakeCipher();
    let release: (() => void) | undefined;
    let held = false;
    const cipher: SecretCipher = {
      isAvailable: base.isAvailable,
      decrypt: base.decrypt,
      async encrypt(plain) {
        if (!held) {
          held = true;
          await new Promise<void>((resolve) => (release = resolve));
        }
        return base.encrypt(plain);
      },
    };
    const store = new SecretStore({ db, cipher });
    const opening = store.open();
    await vi.waitFor(() => expect(release).toBeDefined());
    await store.put('old', 'newer');
    release?.();
    await opening;
    expect(store.get('old')).toBe('newer');
    expect((await opened()).get('old')).toBe('newer');
  });

  it('knownValues (P4-B3) lists the current values for redaction, kept in step with put and delete', async () => {
    const cipher = fakeCipher();
    await (await opened(cipher)).put('first', 'first-value');
    const decrypt = vi.spyOn(cipher, 'decrypt');
    const store = await opened(cipher);
    expect(store.knownValues()).toEqual(['first-value']);
    await store.put('openai', SECRET);
    await store.put('openai', `${SECRET}-2`);
    expect([...store.knownValues()].sort()).toEqual(['first-value', `${SECRET}-2`]);
    store.delete('first');
    expect(store.knownValues()).toEqual([`${SECRET}-2`]);
    // Read once at open, then kept up to date in memory: no decrypt per call.
    expect(decrypt).toHaveBeenCalledTimes(1);
  });

  it('knownValues is empty, never throwing, when encryption is unavailable or a blob is bad', async () => {
    await (await opened()).put('openai', SECRET);
    const locked = new SecretStore({ db, cipher: fakeCipher(false) });
    await locked.open();
    expect(locked.knownValues()).toEqual([]);
    await (await opened()).put('other', 'other-value');
    db.prepare("UPDATE vault SET ciphertext = ? WHERE id = (SELECT id FROM vault_index WHERE label = 'openai')").run(
      Buffer.from('garbage'),
    );
    expect((await opened()).knownValues()).toEqual(['other-value']);
  });
});
