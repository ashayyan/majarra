import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createKeyFileCipher, ensureKeyFile } from '../src/key-cipher.js';

const dirs: string[] = [];
const temp = (): string => {
  const dir = mkdtempSync(path.join(tmpdir(), 'majarra-key-'));
  dirs.push(dir);
  return dir;
};
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

describe('key file cipher', () => {
  it('round-trips a value and never writes it in the clear', async () => {
    const file = path.join(temp(), 'vault.key');
    ensureKeyFile(file);
    const cipher = createKeyFileCipher(file);
    expect(await cipher.isAvailable()).toBe(true);
    const blob = await cipher.encrypt('sk-ant-secret-value-1234567890');
    expect(blob.toString('utf8')).not.toContain('secret');
    expect(await cipher.decrypt(blob)).toEqual({ value: 'sk-ant-secret-value-1234567890', shouldReEncrypt: false });
  });

  it('refuses a changed or foreign blob', async () => {
    const file = path.join(temp(), 'vault.key');
    ensureKeyFile(file);
    const cipher = createKeyFileCipher(file);
    const blob = await cipher.encrypt('value');
    blob[blob.length - 1] = (blob[blob.length - 1] ?? 0) ^ 1;
    await expect(cipher.decrypt(blob)).rejects.toThrow();
    await expect(cipher.decrypt(Buffer.from('v10xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx'))).rejects.toThrow();
  });

  it('never replaces an existing key file', () => {
    const file = path.join(temp(), 'vault.key');
    ensureKeyFile(file);
    const first = readFileSync(file);
    ensureKeyFile(file);
    expect(readFileSync(file).equals(first)).toBe(true);
    expect(first.length).toBe(32);
  });

  it.skipIf(process.platform === 'win32')('keeps the key file readable by its owner only', () => {
    const file = path.join(temp(), 'vault.key');
    ensureKeyFile(file);
    expect(statSync(file).mode & 0o777).toBe(0o600);
  });

  it('is unavailable when the key file is missing or the wrong size', async () => {
    const dir = temp();
    expect(await createKeyFileCipher(path.join(dir, 'none.key')).isAvailable()).toBe(false);
    writeFileSync(path.join(dir, 'short.key'), Buffer.alloc(8));
    expect(await createKeyFileCipher(path.join(dir, 'short.key')).isAvailable()).toBe(false);
  });
});
