// Temporary: what makes Electron crash on a busy Windows machine while it closes, and where.
const { spawn, spawnSync } = require('child_process');
if (process.versions.electron) {
  const { app, safeStorage, crashReporter, BrowserWindow } = require('electron');
  crashReporter.start({ uploadToServer: false });
  const how = process.env.HOW;
  app.on('window-all-closed', () => app.quit());
  app.whenReady().then(async () => {
    if (how === 'encryption') {
      await safeStorage.decryptStringAsync(await safeStorage.encryptStringAsync('x'));
      app.exit(0);
    } else if (how === 'bare') app.exit(0);
    else if (how === 'later') setTimeout(() => app.exit(0), 5000);
    else {
      const win = new BrowserWindow({ width: 900, height: 600 });
      await win.loadURL('data:text/html,<h1>hello');
      setTimeout(() => win.close(), 2000);
    }
  });
} else {
  const exe = require(require.resolve('electron', { paths: [process.cwd()] }));
  const busy = Array.from({ length: 8 }, () => spawn(process.execPath, ['-e', 'for(;;);'], { stdio: 'ignore' }));
  const codes = {};
  const start = Date.now();
  let n = 0;
  for (; n < 120 && Date.now() - start < 11 * 60_000; n++) {
    const out = spawnSync(exe, [__filename], { stdio: 'ignore', timeout: 60_000 });
    const code = out.status === null ? String(out.signal) : '0x' + (out.status >>> 0).toString(16);
    codes[code] = (codes[code] ?? 0) + 1;
  }
  for (const b of busy) b.kill();
  console.log(`MEASURE ${process.env.HOW}: ${JSON.stringify(codes)} of ${n} in ${Date.now() - start} ms`);
}
