import { beforeEach, describe, expect, it, vi } from 'vitest';

const safeStorage = vi.hoisted(() => ({
  isAsyncEncryptionAvailable: vi.fn(async () => true),
  getSelectedStorageBackend: vi.fn(() => 'gnome_libsecret'),
  encryptStringAsync: vi.fn(async (s: string) => Buffer.concat([Buffer.from('v11'), Buffer.from(s, 'utf8').reverse()])),
  decryptStringAsync: vi.fn(async (b: Buffer) => ({
    result: Buffer.from(b.subarray(3)).reverse().toString('utf8'),
    shouldReEncrypt: b.subarray(0, 3).toString() === 'v10',
  })),
  // The deprecated sync calls: never used.
  isEncryptionAvailable: vi.fn(() => true),
  encryptString: vi.fn(),
  decryptString: vi.fn(),
}));
vi.mock('electron', () => ({ safeStorage }));

const { createSafeStorageCipher } = await import('../src/safe-storage-cipher.js');

beforeEach(() => {
  safeStorage.isAsyncEncryptionAvailable.mockReset();
  safeStorage.isAsyncEncryptionAvailable.mockResolvedValue(true);
  safeStorage.getSelectedStorageBackend.mockReturnValue('gnome_libsecret');
  safeStorage.encryptStringAsync.mockClear();
  safeStorage.decryptStringAsync.mockClear();
});

describe('safeStorage cipher (P0-B5)', () => {
  it("uses Electron's async safeStorage by default and round-trips, never the deprecated sync calls", async () => {
    const cipher = createSafeStorageCipher(undefined, 'win32');
    expect(await cipher.isAvailable()).toBe(true);
    const blob = await cipher.encrypt('sk-1');
    expect(safeStorage.encryptStringAsync).toHaveBeenCalledWith('sk-1');
    expect(await cipher.decrypt(blob)).toEqual({ value: 'sk-1', shouldReEncrypt: false });
    expect(safeStorage.decryptStringAsync).toHaveBeenCalledWith(blob);
    expect(safeStorage.isEncryptionAvailable).not.toHaveBeenCalled();
    expect(safeStorage.encryptString).not.toHaveBeenCalled();
    expect(safeStorage.decryptString).not.toHaveBeenCalled();
  });

  it('passes on when the OS asks for a value to be encrypted again', async () => {
    const old = Buffer.concat([Buffer.from('v10'), Buffer.from('sk-old', 'utf8').reverse()]);
    expect(await createSafeStorageCipher(undefined, 'win32').decrypt(old)).toEqual({ value: 'sk-old', shouldReEncrypt: true });
  });

  it('refuses a decrypt answer with no text', async () => {
    safeStorage.decryptStringAsync.mockResolvedValueOnce({ result: undefined as unknown as string, shouldReEncrypt: false });
    await expect(createSafeStorageCipher(undefined, 'win32').decrypt(Buffer.from('v11x'))).rejects.toThrow(/no text/);
  });

  it('is unavailable when safeStorage says encryption is unavailable', async () => {
    safeStorage.isAsyncEncryptionAvailable.mockResolvedValue(false);
    expect(await createSafeStorageCipher(undefined, 'win32').isAvailable()).toBe(false);
  });

  it("treats Linux 'basic_text' as unavailable: that backend uses a hardcoded key", async () => {
    safeStorage.getSelectedStorageBackend.mockReturnValue('basic_text');
    const cipher = createSafeStorageCipher(undefined, 'linux');
    expect(await cipher.isAvailable()).toBe(false);
    await expect(cipher.encrypt('sk-1')).rejects.toThrow(/not available/);
    await expect(cipher.decrypt(Buffer.from('v11x'))).rejects.toThrow(/not available/);
    expect(safeStorage.encryptStringAsync).not.toHaveBeenCalled();
    expect(safeStorage.decryptStringAsync).not.toHaveBeenCalled();
  });

  it("treats Linux 'unknown' backend as unavailable too", async () => {
    safeStorage.getSelectedStorageBackend.mockReturnValue('unknown');
    expect(await createSafeStorageCipher(undefined, 'linux').isAvailable()).toBe(false);
  });

  it('asks for the backend only after the async encryptor is ready, since that is what picks it on Linux', async () => {
    const order: string[] = [];
    safeStorage.isAsyncEncryptionAvailable.mockImplementation(async () => {
      order.push('ready');
      return true;
    });
    safeStorage.getSelectedStorageBackend.mockImplementation(() => {
      order.push('backend');
      return 'gnome_libsecret';
    });
    await createSafeStorageCipher(undefined, 'linux').isAvailable();
    expect(order).toEqual(['ready', 'backend']);
  });

  it('accepts a real Linux keyring backend', async () => {
    for (const backend of ['gnome_libsecret', 'kwallet5', 'kwallet6']) {
      safeStorage.getSelectedStorageBackend.mockReturnValue(backend);
      expect(await createSafeStorageCipher(undefined, 'linux').isAvailable()).toBe(true);
    }
  });

  it('ignores the backend check off Linux, where the method does not apply', async () => {
    safeStorage.getSelectedStorageBackend.mockReturnValue('basic_text');
    expect(await createSafeStorageCipher(undefined, 'win32').isAvailable()).toBe(true);
  });

  it('reports unavailable rather than throwing when safeStorage itself throws or rejects', async () => {
    safeStorage.isAsyncEncryptionAvailable.mockImplementation(() => {
      throw new Error('not ready');
    });
    expect(await createSafeStorageCipher(undefined, 'win32').isAvailable()).toBe(false);
    safeStorage.isAsyncEncryptionAvailable.mockRejectedValue(new Error('not ready'));
    expect(await createSafeStorageCipher(undefined, 'win32').isAvailable()).toBe(false);
  });

  it('refuses to encrypt when unavailable instead of storing plaintext', async () => {
    safeStorage.isAsyncEncryptionAvailable.mockResolvedValue(false);
    await expect(createSafeStorageCipher(undefined, 'win32').encrypt('sk-1')).rejects.toThrow(/not available/);
    expect(safeStorage.encryptStringAsync).not.toHaveBeenCalled();
  });
});
