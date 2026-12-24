// Temporary: which part of the key storage check makes Electron crash on a busy Windows machine, and where.
const { spawn, spawnSync } = require('child_process');
const fs = require('fs');
const path = require('path');
const check = path.join(__dirname, 'safe-storage-check.cjs');
const how = process.env.HOW;
if (process.versions.electron) {
  const { app, safeStorage, crashReporter } = require('electron');
  if (how === 'reporter') {
    crashReporter.start({ uploadToServer: false });
    require(check);
  } else {
    app.whenReady().then(async () => {
      if (how === 'print-only') for (let i = 0; i < 4; i++) console.log('a line as long as the ones that the real check prints, number ' + i);
      if (how === 'no-sync') {
        const back = await safeStorage.decryptStringAsync(await safeStorage.encryptStringAsync('x'));
        console.log('async round trip ok, shouldReEncrypt=' + back.shouldReEncrypt);
      }
      app.exit(0);
    });
  }
} else {
  const exe = require(require.resolve('electron', { paths: [process.cwd()] }));
  const env = { ...process.env };
  delete env.ELECTRON_RUN_AS_NODE;
  const own = ['reporter', 'print-only', 'no-sync'].includes(how);
  const cdb = 'C:\\Program Files (x86)\\Windows Kits\\10\\Debuggers\\x64\\cdb.exe';
  const run = () => {
    if (how === 'debugger') {
      return spawnSync(cdb, ['-G', '-cf', 'C:\\dumps\\start.txt', exe, check], { env, stdio: 'ignore', timeout: 120_000 });
    }
    return spawnSync(exe, [own ? __filename : check], { env, stdio: how === 'no-output' ? 'ignore' : 'inherit', timeout: 60_000 });
  };
  if (how === 'debugger') fs.writeFileSync('C:\\dumps\\start.txt', 'sxe -c ".dump /mhi /u C:\\\\dumps\\\\crash.dmp;q" av\ng\n');
  const busy = Array.from({ length: 12 }, () => spawn(process.execPath, ['-e', 'for(;;);'], { stdio: 'ignore' }));
  const codes = {};
  const start = Date.now();
  let n = 0;
  for (; n < 200 && Date.now() - start < 13 * 60_000; n++) {
    const out = run();
    const code = out.status === null ? String(out.signal ?? out.error) : '0x' + (out.status >>> 0).toString(16);
    codes[code] = (codes[code] ?? 0) + 1;
  }
  for (const b of busy) b.kill();
  console.log(`\nMEASURE ${how}: ${JSON.stringify(codes)} of ${n} in ${Date.now() - start} ms`);
}
