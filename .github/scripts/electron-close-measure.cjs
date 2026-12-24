// Temporary: how often Electron crashes on Windows when it is closed right after it started, and after what.
const { spawnSync } = require('child_process');
const electron = (() => { try { return require('electron'); } catch { return null; } })();
if (process.versions.electron) {
  const { app, safeStorage } = electron;
  const how = process.env.HOW;
  app.whenReady().then(async () => {
    if (/available|async|full/.test(how)) await safeStorage.isAsyncEncryptionAvailable();
    if (/async|full/.test(how)) await safeStorage.decryptStringAsync(await safeStorage.encryptStringAsync('x'));
    if (/sync-only|full/.test(how)) { safeStorage.isEncryptionAvailable(); safeStorage.decryptString(safeStorage.encryptString('x')); }
    if (/later/.test(how)) await new Promise((r) => setTimeout(r, 1000));
    if (/quit/.test(how)) app.quit();
    else app.exit(0);
  });
} else {
  const exe = require(require.resolve('electron', { paths: [process.cwd()] }));
  for (const how of ['bare', 'bare-quit', 'available', 'async', 'sync-only', 'full', 'full-quit', 'full-later']) {
    const codes = {};
    const start = Date.now();
    for (let i = 0; i < 40; i++) {
      const out = spawnSync(exe, [__filename], { env: { ...process.env, HOW: how }, stdio: 'ignore', timeout: 30_000 });
      const code = out.status === null ? String(out.signal) : '0x' + (out.status >>> 0).toString(16);
      codes[code] = (codes[code] ?? 0) + 1;
    }
    console.log(`MEASURE ${how}: ${JSON.stringify(codes)} in ${Date.now() - start} ms`);
  }
}
