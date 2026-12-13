import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import { chmodSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import type { SecretCipher } from '@majarra/core';

/**
 * The vault's cipher on a server with no desktop keyring: AES-256-GCM under a random 32-byte key
 * kept in its own file, readable by the service user only (0600). The server is the person's own
 * and only they hold root on it; the key never leaves the file, a log or this process.
 */

const VERSION = Buffer.from('k1');
const IV_BYTES = 12;
const TAG_BYTES = 16;
const KEY_BYTES = 32;

/** Makes the key file once (never replaces one: that would lose every saved key). */
export function ensureKeyFile(file: string): void {
  if (existsSync(file)) return;
  writeFileSync(file, randomBytes(KEY_BYTES), { mode: 0o600, flag: 'wx' });
  chmodSync(file, 0o600);
}

export function createKeyFileCipher(file: string): SecretCipher {
  let key: Buffer | null = null;
  const load = (): Buffer => {
    if (key) return key;
    const bytes = readFileSync(file);
    if (bytes.length !== KEY_BYTES) throw new Error('The key file is not 32 bytes');
    key = bytes;
    return key;
  };
  return {
    async isAvailable() {
      try {
        load();
        return true;
      } catch {
        return false;
      }
    },
    async encrypt(plain) {
      const iv = randomBytes(IV_BYTES);
      const cipher = createCipheriv('aes-256-gcm', load(), iv);
      const body = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
      return Buffer.concat([VERSION, iv, cipher.getAuthTag(), body]);
    },
    async decrypt(blob) {
      if (blob.length < VERSION.length + IV_BYTES + TAG_BYTES || !blob.subarray(0, VERSION.length).equals(VERSION)) {
        throw new Error('Not a value this server wrote');
      }
      const iv = blob.subarray(VERSION.length, VERSION.length + IV_BYTES);
      const tag = blob.subarray(VERSION.length + IV_BYTES, VERSION.length + IV_BYTES + TAG_BYTES);
      const decipher = createDecipheriv('aes-256-gcm', load(), iv);
      decipher.setAuthTag(tag);
      const value = Buffer.concat([decipher.update(blob.subarray(VERSION.length + IV_BYTES + TAG_BYTES)), decipher.final()]).toString('utf8');
      return { value, shouldReEncrypt: false };
    },
  };
}
