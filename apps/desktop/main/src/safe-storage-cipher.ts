import { safeStorage as electronSafeStorage } from 'electron';
import type { SecretCipher } from '@majarra/core';

/**
 * The slice of Electron's safeStorage the secret store needs, so it can be tested without
 * Electron. Windows and macOS use the async calls. Linux keeps the sync calls (deprecated in
 * Electron 45, gone in 46): see createSafeStorageCipher for why.
 */
export interface SafeStorageLike {
  isAsyncEncryptionAvailable(): Promise<boolean>;
  encryptStringAsync(plainText: string): Promise<Buffer>;
  decryptStringAsync(encrypted: Buffer): Promise<{ result: string; shouldReEncrypt: boolean }>;
  /** Absent once Electron drops the sync API; Linux then refuses to store. */
  isEncryptionAvailable?(): boolean;
  encryptString?(plainText: string): Buffer;
  decryptString?(encrypted: Buffer): string;
  /** Linux only: the sync API's backend. */
  getSelectedStorageBackend(): string;
}

/**
 * Linux backends that do not really protect a secret. With 'basic_text' Chromium encrypts with
 * a fixed key built into the source code, and encryption still says it is available: anyone who
 * can read the database could decrypt every value. 'unknown' means the backend was not chosen yet
 * (called before app ready). In both cases we refuse to store rather than pretend.
 */
const WEAK_LINUX_BACKENDS: ReadonlySet<string> = new Set(['basic_text', 'unknown']);

const unavailable = (): never => {
  throw new Error('OS encryption is not available');
};

/**
 * SecretCipher over Electron's safeStorage. Call after app ready. Unavailable means the store
 * refuses put and get.
 *
 * - Windows (DPAPI) and macOS (Keychain): the async calls. Blobs written by the old sync
 *   encryptString still decrypt; the OS may ask for them to be encrypted again, and the stores
 *   do that when they open.
 * - Linux: the sync calls, as before. The async encryptor picks its own provider (the secret
 *   portal, the Secret Service, or a fallback with a key built into the source), and nothing tells
 *   us which one it used, so getSelectedStorageBackend cannot vouch for it. It also has no KWallet
 *   provider and looks for an app-named keyring entry, so secrets saved through KWallet would not
 *   read back. Until Electron can tell us the async provider, Linux stays on the sync calls and
 *   refuses to store when they are gone.
 */
export function createSafeStorageCipher(
  safeStorage: SafeStorageLike = electronSafeStorage,
  platform: NodeJS.Platform = process.platform,
): SecretCipher {
  if (platform === 'linux') return linuxCipher(safeStorage);
  const isAvailable = async (): Promise<boolean> => {
    try {
      return (await safeStorage.isAsyncEncryptionAvailable()) === true;
    } catch {
      return false;
    }
  };
  return {
    isAvailable,
    async encrypt(plain) {
      // Never fall through to plaintext, whatever the caller checked.
      if (!(await isAvailable())) unavailable();
      return safeStorage.encryptStringAsync(plain);
    },
    async decrypt(blob) {
      if (!(await isAvailable())) unavailable();
      const out = await safeStorage.decryptStringAsync(blob);
      if (typeof out?.result !== 'string') throw new Error('Decrypting gave no text');
      return { value: out.result, shouldReEncrypt: out.shouldReEncrypt === true };
    },
  };
}

function linuxCipher(safeStorage: SafeStorageLike): SecretCipher {
  const isAvailable = (): boolean => {
    try {
      if (typeof safeStorage.isEncryptionAvailable !== 'function' || !safeStorage.isEncryptionAvailable()) return false;
      return !WEAK_LINUX_BACKENDS.has(safeStorage.getSelectedStorageBackend());
    } catch {
      return false;
    }
  };
  return {
    isAvailable: () => Promise.resolve(isAvailable()),
    encrypt(plain) {
      // Never fall through to plaintext or to the weak backend, whatever the caller checked.
      if (!isAvailable() || !safeStorage.encryptString) return Promise.reject(new Error('OS encryption is not available'));
      try {
        return Promise.resolve(safeStorage.encryptString(plain));
      } catch (err) {
        return Promise.reject(err instanceof Error ? err : new Error('Encrypting failed'));
      }
    },
    decrypt(blob) {
      if (!isAvailable() || !safeStorage.decryptString) return Promise.reject(new Error('OS encryption is not available'));
      try {
        return Promise.resolve({ value: safeStorage.decryptString(blob), shouldReEncrypt: false });
      } catch (err) {
        return Promise.reject(err instanceof Error ? err : new Error('Decrypting failed'));
      }
    },
  };
}
