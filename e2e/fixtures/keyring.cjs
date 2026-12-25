/* eslint-disable @typescript-eslint/no-require-imports, no-undef -- Electron's -r loads CommonJS only */
// Gives main a keyring on a Linux machine that has none, so that a key can be moved to the vault there. Runs before the app.
const { safeStorage } = require('electron');
if (process.platform === 'linux') {
  const mix = (bytes) => Buffer.from(bytes.map((b) => b ^ 0x5a));
  Object.assign(safeStorage, {
    getSelectedStorageBackend: () => 'gnome_libsecret',
    isEncryptionAvailable: () => true,
    encryptString: (words) => mix(Buffer.from(words, 'utf8')),
    decryptString: (bytes) => mix(bytes).toString('utf8'),
  });
}
