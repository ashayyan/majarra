import { safeStorage as electronSafeStorage } from 'electron';
import type { SecretCipher } from '@majarra/core';

/**
 * The slice of Electron's safeStorage the secret store needs, so it can be tested without
 * Electron. Only the async calls: the sync ones are deprecated in Electron 45 and go in 46.
 */
export interface SafeStorageLike {
  isAsyncEncryptionAvailable(): Promise<boolean>;
  encryptStringAsync(plainText: string): Promise<Buffer>;
  decryptStringAsync(encrypted: Buffer): Promise<{ result: string; shouldReEncrypt: boolean }>;
  /** Linux only. */
  getSelectedStorageBackend(): string;
}

/**
 * Linux backends that do not really protect a secret. With 'basic_text' Chromium encrypts with
 * a fixed key built into the source code, and encryption still says it is available: anyone who
 * can read the database could decrypt every value. 'unknown' means the backend was not chosen yet
 * (called before app ready). In both cases we refuse to store rather than pretend.
 */
const WEAK_LINUX_BACKENDS: ReadonlySet<string> = new Set(['basic_text', 'unknown']);

/**
 * SecretCipher over Electron's async safeStorage (DPAPI on Windows, Keychain on macOS, libsecret
 * or KWallet on Linux). Call after app ready. Unavailable means the store refuses put and get.
 * Blobs written by the old sync encryptString still decrypt here; the OS may ask for them to be
 * encrypted again, and the stores do that when they open.
 */
export function createSafeStorageCipher(
  safeStorage: SafeStorageLike = electronSafeStorage,
  platform: NodeJS.Platform = process.platform,
): SecretCipher {
  const isAvailable = async (): Promise<boolean> => {
    try {
      // Resolve the async encryptor first: on Linux it is what picks the backend.
      if ((await safeStorage.isAsyncEncryptionAvailable()) !== true) return false;
      if (platform === 'linux' && WEAK_LINUX_BACKENDS.has(safeStorage.getSelectedStorageBackend())) return false;
      return true;
    } catch {
      return false;
    }
  };
  return {
    isAvailable,
    async encrypt(plain) {
      // Never fall through to plaintext or to the weak backend, whatever the caller checked.
      if (!(await isAvailable())) throw new Error('OS encryption is not available');
      return safeStorage.encryptStringAsync(plain);
    },
    async decrypt(blob) {
      if (!(await isAvailable())) throw new Error('OS encryption is not available');
      const out = await safeStorage.decryptStringAsync(blob);
      if (typeof out?.result !== 'string') throw new Error('Decrypting gave no text');
      return { value: out.result, shouldReEncrypt: out.shouldReEncrypt === true };
    },
  };
}
