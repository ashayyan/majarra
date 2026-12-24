// Starts the pinned Electron on safe-storage-check.cjs and passes on its exit code.
// Run from apps/desktop/main.
const { spawnSync } = require('child_process');
const path = require('path');
const exe = require(require.resolve('electron', { paths: [process.cwd()] }));
const script = path.join(__dirname, 'safe-storage-check.cjs');
const env = { ...process.env };
delete env.ELECTRON_RUN_AS_NODE;
const out = spawnSync(exe, [script], { stdio: 'inherit', env, timeout: 60_000 });
if (out.error) {
  console.error('could not start Electron: ' + out.error.message);
  process.exit(1);
}
if (out.status !== 0) {
  // The check says why it failed; Electron going down by itself says nothing, so say how it ended.
  const code = out.status === null ? `signal ${out.signal}` : `code ${out.status} (0x${(out.status >>> 0).toString(16)})`;
  console.error('Electron ended with ' + code);
}
process.exit(out.status ?? 1);
