import { beforeEach, describe, expect, it, vi } from 'vitest';

const safeStorage = vi.hoisted(() => ({
  isEncryptionAvailable: vi.fn(() => true),
  getSelectedStorageBackend: vi.fn(() => 'gnome_libsecret'),
  encryptString: vi.fn((s: string) => Buffer.concat([Buffer.from('v11'), Buffer.from(s, 'utf8').reverse()])),
  decryptString: vi.fn((b: Buffer) => Buffer.from(b.subarray(3)).reverse().toString('utf8')),
}));
vi.mock('electron', () => ({ safeStorage }));

const { createSafeStorageCipher } = await import('../src/safe-storage-cipher.js');

beforeEach(() => {
  safeStorage.isEncryptionAvailable.mockReturnValue(true);
  safeStorage.getSelectedStorageBackend.mockReturnValue('gnome_libsecret');
  safeStorage.encryptString.mockClear();
  safeStorage.decryptString.mockClear();
});

describe('safeStorage cipher (P0-B5)', () => {
  it("uses Electron's safeStorage by default and round-trips", () => {
    const cipher = createSafeStorageCipher(undefined, 'win32');
    expect(cipher.isAvailable()).toBe(true);
    const blob = cipher.encrypt('sk-1');
    expect(safeStorage.encryptString).toHaveBeenCalledWith('sk-1');
    expect(cipher.decrypt(blob)).toBe('sk-1');
    expect(safeStorage.decryptString).toHaveBeenCalledWith(blob);
  });

  it('is unavailable when safeStorage says encryption is unavailable', () => {
    safeStorage.isEncryptionAvailable.mockReturnValue(false);
    expect(createSafeStorageCipher(undefined, 'win32').isAvailable()).toBe(false);
  });

  it("treats Linux 'basic_text' as unavailable: that backend uses a hardcoded key", () => {
    safeStorage.getSelectedStorageBackend.mockReturnValue('basic_text');
    const cipher = createSafeStorageCipher(undefined, 'linux');
    expect(cipher.isAvailable()).toBe(false);
    expect(() => cipher.encrypt('sk-1')).toThrow(/not available/);
    expect(safeStorage.encryptString).not.toHaveBeenCalled();
  });

  it("treats Linux 'unknown' backend as unavailable too", () => {
    safeStorage.getSelectedStorageBackend.mockReturnValue('unknown');
    expect(createSafeStorageCipher(undefined, 'linux').isAvailable()).toBe(false);
  });

  it('accepts a real Linux keyring backend', () => {
    for (const backend of ['gnome_libsecret', 'kwallet5', 'kwallet6']) {
      safeStorage.getSelectedStorageBackend.mockReturnValue(backend);
      expect(createSafeStorageCipher(undefined, 'linux').isAvailable()).toBe(true);
    }
  });

  it('ignores the backend check off Linux, where the method does not apply', () => {
    safeStorage.getSelectedStorageBackend.mockReturnValue('basic_text');
    expect(createSafeStorageCipher(undefined, 'win32').isAvailable()).toBe(true);
  });

  it('reports unavailable rather than throwing when safeStorage itself throws', () => {
    safeStorage.isEncryptionAvailable.mockImplementation(() => {
      throw new Error('not ready');
    });
    expect(createSafeStorageCipher(undefined, 'win32').isAvailable()).toBe(false);
  });

  it('refuses to encrypt when unavailable instead of storing plaintext', () => {
    safeStorage.isEncryptionAvailable.mockReturnValue(false);
    expect(() => createSafeStorageCipher(undefined, 'win32').encrypt('sk-1')).toThrow(/not available/);
    expect(safeStorage.encryptString).not.toHaveBeenCalled();
  });
});
