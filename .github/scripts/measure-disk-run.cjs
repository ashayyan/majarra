// Temporary: runs the tests part by part while measure-disk.cjs times flushes on both drives.
const { spawn, spawnSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const [work, testTemp, quick, ...probeDirs] = process.argv.slice(2);
fs.mkdirSync(work, { recursive: true });
fs.mkdirSync(testTemp, { recursive: true });
const at = (name) => path.join(work, name);
const mark = (name) => fs.appendFileSync(at('marks.txt'), `${Date.now()} ${name}\n`);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const env = { ...process.env, TEMP: testTemp, TMP: testTemp, TMPDIR: testTemp, NO_COLOR: '1' };
function tests(name, dir, ...files) {
  mark(name);
  const vitest = path.resolve('node_modules/vitest/vitest.mjs');
  const r = spawnSync(process.execPath, [vitest, 'run', ...files, '--reporter=verbose'], { cwd: dir, env, encoding: 'utf8', maxBuffer: 1 << 28 });
  const all = `${r.stdout}\n${r.stderr}`;
  const lines = all.split(/\r?\n/).filter((l) => /^\s+(Tests|Duration) |^ FAIL|store-start.*\dms$|server keeps a copy.*\dms$|worktree-push-handlers.*\dms$/.test(l));
  console.log(`=== ${name} (exit ${r.status})\n${lines.join('\n')}`);
  if (!/^\s+Tests /m.test(all)) console.log(`NOTHING RAN:\n${all.slice(-1500)}`);
}
(async () => {
  mark('quiet before');
  const probe = spawn(process.execPath, [path.join(__dirname, 'measure-disk.cjs'), at('flush.txt'), at('stop'), ...probeDirs], { stdio: 'inherit' });
  await sleep(quick === 'quick' ? 1000 : 15_000);
  const start = ['apps/desktop/main', 'test/store-start.test.ts'];
  tests('start alone 1', ...start);
  tests('start alone 2', ...start);
  if (quick !== 'quick') {
    tests('main before core', 'apps/desktop/main');
    tests('core', 'packages/core');
    tests('server after core', 'apps/server');
    tests('main after core', 'apps/desktop/main');
    tests('core again', 'packages/core');
    tests('main after core again', 'apps/desktop/main');
  } else tests('server after core', 'apps/server', 'test/safety-copy.test.ts');
  mark('quiet after');
  await sleep(quick === 'quick' ? 500 : 20_000);
  tests('start alone 3', ...start);
  fs.writeFileSync(at('stop'), '');
  await new Promise((r) => probe.once('exit', r));
  spawnSync(process.execPath, [path.join(__dirname, 'measure-disk-report.cjs'), at('flush.txt'), at('marks.txt')], { stdio: 'inherit' });
})();
