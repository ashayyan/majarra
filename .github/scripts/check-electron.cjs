// P0-Q1: fail CI if the pinned Electron binary was not fetched during install.
// Run from apps/desktop/main.
const fs = require('fs');
const path = require('path');
const want = require(path.resolve('package.json')).devDependencies.electron;
let exe;
try {
  exe = require(require.resolve('electron', { paths: [process.cwd()] }));
} catch (e) {
  console.error('require("electron") failed: ' + e.message);
  process.exit(1);
}
console.log('electron path: ' + JSON.stringify(exe));
if (typeof exe !== 'string' || !fs.existsSync(exe)) {
  console.error('Electron binary missing after install (its install script did not run?)');
  process.exit(1);
}
const vf = path.join(path.dirname(exe), 'version');
const got = fs.existsSync(vf) ? fs.readFileSync(vf, 'utf8').trim().replace(/^v/, '') : '(no version file)';
console.log('electron version: ' + got + ' (pinned ' + want + ')');
if (got !== want) {
  console.error('Installed Electron does not match the pinned version');
  process.exit(1);
}
