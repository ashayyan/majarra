// Temporary: how often Electron crashes on Windows when it is closed right after it started, and after what.
const { spawn, spawnSync } = require('child_process');
const fs = require('fs');
const path = require('path');
const exe = require(require.resolve('electron', { paths: [process.cwd()] }));
const check = path.join(__dirname, 'safe-storage-check.cjs');
const env = { ...process.env };
delete env.ELECTRON_RUN_AS_NODE;
const profile = path.join(process.env.APPDATA ?? '', 'Electron');
const run = (stdio) => {
  const out = spawnSync(exe, [check], { env, stdio, timeout: 60_000 });
  return out.status === null ? String(out.signal) : '0x' + (out.status >>> 0).toString(16);
};
const count = (name, times, stdio, fresh) => {
  const codes = {};
  const start = Date.now();
  for (let i = 0; i < times; i++) {
    if (fresh) fs.rmSync(profile, { recursive: true, force: true, maxRetries: 10 });
    const code = run(stdio);
    codes[code] = (codes[code] ?? 0) + 1;
  }
  console.log(`MEASURE ${name}: ${JSON.stringify(codes)} in ${Date.now() - start} ms`);
};
count('the very first start', 1, 'inherit', false);
count('console', 30, 'inherit', false);
count('fresh profile', 30, 'inherit', true);
const busy = Array.from({ length: 12 }, () => spawn(process.execPath, ['-e', 'for(;;);'], { stdio: 'ignore' }));
count('busy machine', 40, 'inherit', false);
count('busy machine, fresh profile', 40, 'inherit', true);
for (const b of busy) b.kill();
