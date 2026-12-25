// Starts the pinned Electron on safe-storage-check.cjs and fails unless the check says it passed.
// Run from apps/desktop/main.
//
// Electron 45.7.0 on Windows sometimes crashes with an access violation while it closes: about 2 to 5
// in 100 closes on a very busy machine, 1 in 366 on a quiet one. A script that only prints and closes
// does it too, so it says nothing about the keys. The check therefore leaves its verdict in a file
// before it closes, and that one crash after a "passed" is reported but does not fail the job.
const { spawnSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const ACCESS_VIOLATION = 0xc0000005;
const exe = require(require.resolve('electron', { paths: [process.cwd()] }));
const script = path.join(__dirname, 'safe-storage-check.cjs');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'majarra-key-check-'));
const verdictFile = path.join(dir, 'verdict.txt');
const env = { ...process.env, MAJARRA_CHECK_VERDICT: verdictFile };
delete env.ELECTRON_RUN_AS_NODE;
const out = spawnSync(exe, [script], { stdio: 'inherit', env, timeout: 60_000 });
const passed = fs.existsSync(verdictFile) && fs.readFileSync(verdictFile, 'utf8') === 'passed';
fs.rmSync(dir, { recursive: true, force: true });
if (out.error) {
  console.error('could not run Electron: ' + out.error.message);
  process.exit(1);
}
if (out.status !== 0) {
  // The check says why it failed; Electron going down by itself says nothing, so say how it ended.
  const code = out.status === null ? `signal ${out.signal}` : `code ${out.status} (0x${(out.status >>> 0).toString(16)})`;
  console.error('Electron ended with ' + code);
  if (passed && out.status !== null && out.status >>> 0 === ACCESS_VIOLATION) {
    console.log('::warning::The key storage check passed, then Electron crashed while closing (known in Electron 45.7.0).');
    process.exit(0);
  }
  process.exit(out.status || 1);
}
if (!passed) {
  console.error('Electron closed before the check gave a verdict');
  process.exit(1);
}
