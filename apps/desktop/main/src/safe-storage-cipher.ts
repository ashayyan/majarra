import { safeStorage as electronSafeStorage } from 'electron';
import type { SecretCipher } from '@majarra/core';

/** The slice of Electron's safeStorage the secret store needs, so it can be tested without Electron. */
export interface SafeStorageLike {
  isEncryptionAvailable(): boolean;
  encryptString(plainText: string): Buffer;
  decryptString(encrypted: Buffer): string;
  /** Linux only. */
  getSelectedStorageBackend(): string;
}

/**
 * Linux backends that do not really protect a secret. With 'basic_text' Chromium encrypts with
 * a fixed key built into the source code, and isEncryptionAvailable() still says true: anyone who
 * can read the database could decrypt every value. 'unknown' means the backend was not chosen yet
 * (called before app ready). In both cases we refuse to store rather than pretend.
 */
const WEAK_LINUX_BACKENDS: ReadonlySet<string> = new Set(['basic_text', 'unknown']);

/**
 * SecretCipher over Electron safeStorage (DPAPI on Windows, Keychain on macOS, libsecret or
 * KWallet on Linux). Call after app ready. Unavailable means the store refuses put and get.
 */
export function createSafeStorageCipher(
  safeStorage: SafeStorageLike = electronSafeStorage,
  platform: NodeJS.Platform = process.platform,
): SecretCipher {
  const isAvailable = (): boolean => {
    try {
      if (!safeStorage.isEncryptionAvailable()) return false;
      if (platform === 'linux' && WEAK_LINUX_BACKENDS.has(safeStorage.getSelectedStorageBackend())) return false;
      return true;
    } catch {
      return false;
    }
  };
  return {
    isAvailable,
    encrypt(plain) {
      // Never fall through to plaintext or to the weak backend, whatever the caller checked.
      if (!isAvailable()) throw new Error('OS encryption is not available');
      return safeStorage.encryptString(plain);
    },
    decrypt(blob) {
      if (!isAvailable()) throw new Error('OS encryption is not available');
      return safeStorage.decryptString(blob);
    },
  };
}
