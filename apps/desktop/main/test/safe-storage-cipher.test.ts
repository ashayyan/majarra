import { beforeEach, describe, expect, it, vi } from 'vitest';

const safeStorage = vi.hoisted(() => ({
  isAsyncEncryptionAvailable: vi.fn(async () => true),
  getSelectedStorageBackend: vi.fn(() => 'gnome_libsecret'),
  encryptStringAsync: vi.fn(async (s: string) => Buffer.concat([Buffer.from('v11'), Buffer.from(s, 'utf8').reverse()])),
  decryptStringAsync: vi.fn(async (b: Buffer) => ({
    result: Buffer.from(b.subarray(3)).reverse().toString('utf8'),
    shouldReEncrypt: b.subarray(0, 3).toString() === 'v10',
  })),
  // The deprecated sync calls: Linux only.
  isEncryptionAvailable: vi.fn(() => true),
  encryptString: vi.fn((s: string) => Buffer.concat([Buffer.from('v11'), Buffer.from(s, 'utf8')])),
  decryptString: vi.fn((b: Buffer) => b.subarray(3).toString('utf8')),
}));
vi.mock('electron', () => ({ safeStorage }));

const { createSafeStorageCipher } = await import('../src/safe-storage-cipher.js');

beforeEach(() => {
  safeStorage.isAsyncEncryptionAvailable.mockReset();
  safeStorage.isAsyncEncryptionAvailable.mockResolvedValue(true);
  safeStorage.getSelectedStorageBackend.mockReturnValue('gnome_libsecret');
  safeStorage.encryptStringAsync.mockClear();
  safeStorage.decryptStringAsync.mockClear();
  safeStorage.isEncryptionAvailable.mockReset();
  safeStorage.isEncryptionAvailable.mockReturnValue(true);
  safeStorage.encryptString.mockClear();
  safeStorage.decryptString.mockClear();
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
    expect(safeStorage.encryptString).not.toHaveBeenCalled();
    expect(safeStorage.decryptString).not.toHaveBeenCalled();
  });

  it("treats Linux 'unknown' backend as unavailable too", async () => {
    safeStorage.getSelectedStorageBackend.mockReturnValue('unknown');
    expect(await createSafeStorageCipher(undefined, 'linux').isAvailable()).toBe(false);
  });

  it('keeps Linux on the sync calls, whose backend can be checked, and never uses the async encryptor there', async () => {
    for (const backend of ['gnome_libsecret', 'kwallet5', 'kwallet6']) {
      safeStorage.getSelectedStorageBackend.mockReturnValue(backend);
      const cipher = createSafeStorageCipher(undefined, 'linux');
      expect(await cipher.isAvailable()).toBe(true);
      const blob = await cipher.encrypt('sk-1');
      expect(await cipher.decrypt(blob)).toEqual({ value: 'sk-1', shouldReEncrypt: false });
    }
    expect(safeStorage.encryptString).toHaveBeenCalledWith('sk-1');
    expect(safeStorage.isAsyncEncryptionAvailable).not.toHaveBeenCalled();
    expect(safeStorage.encryptStringAsync).not.toHaveBeenCalled();
    expect(safeStorage.decryptStringAsync).not.toHaveBeenCalled();
  });

  it('refuses to store on Linux once the sync calls are gone, rather than trust an unknown provider', async () => {
    const asyncOnly = {
      isAsyncEncryptionAvailable: safeStorage.isAsyncEncryptionAvailable,
      encryptStringAsync: safeStorage.encryptStringAsync,
      decryptStringAsync: safeStorage.decryptStringAsync,
      getSelectedStorageBackend: safeStorage.getSelectedStorageBackend,
    };
    const cipher = createSafeStorageCipher(asyncOnly, 'linux');
    expect(await cipher.isAvailable()).toBe(false);
    await expect(cipher.encrypt('sk-1')).rejects.toThrow(/not available/);
    expect(safeStorage.encryptStringAsync).not.toHaveBeenCalled();
  });

  it('reports a Linux keyring failure as a rejection, not a throw', async () => {
    safeStorage.decryptString.mockImplementationOnce(() => {
      throw new Error('Error while decrypting the ciphertext provided to safeStorage.decryptString.');
    });
    const cipher = createSafeStorageCipher(undefined, 'linux');
    await expect(cipher.decrypt(Buffer.from('v11x'))).rejects.toThrow(/decrypting/);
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
