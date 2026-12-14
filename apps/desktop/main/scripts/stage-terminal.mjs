// P7-B6: copies node-pty (JavaScript and its Node-API prebuilds) to build-terminal/node_modules,
// which electron-builder puts in resources/terminal, outside the asar because it is native. Main
// loads it from there on the first terminal open. Only this platform's prebuilds are kept; a
// platform without one gets an empty folder and the terminal shows as not available.
import { chmodSync, cpSync, existsSync, mkdirSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import process from 'node:process';

const here = path.resolve(import.meta.dirname, '..');
const out = path.join(here, 'build-terminal');
const require = createRequire(path.join(here, 'package.json'));
const pty = realpathSync(path.dirname(require.resolve('node-pty/package.json')));
const prebuilds = path.join(pty, 'prebuilds');
const mine = existsSync(prebuilds) ? readdirSync(prebuilds).filter((d) => d.startsWith(`${process.platform}-`)) : [];

rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });
if (mine.length === 0) {
  writeFileSync(path.join(out, 'README.txt'), `No terminal for ${process.platform} in this build.\n`);
} else {
  const dest = path.join(out, 'node_modules', 'node-pty');
  // What node-pty needs at run time: its package.json, lib and this platform's prebuilds.
  cpSync(path.join(pty, 'package.json'), path.join(dest, 'package.json'));
  cpSync(path.join(pty, 'LICENSE'), path.join(dest, 'LICENSE'));
  cpSync(path.join(pty, 'lib'), path.join(dest, 'lib'), {
    recursive: true,
    dereference: true,
    filter: (src) => !/\.test\.js$|\.map$/.test(src),
  });
  for (const dir of mine) {
    cpSync(path.join(prebuilds, dir), path.join(dest, 'prebuilds', dir), { recursive: true, dereference: true });
    // macOS: node-pty runs spawn-helper to start the shell; the package does not always ship it executable.
    const helper = path.join(dest, 'prebuilds', dir, 'spawn-helper');
    if (existsSync(helper)) chmodSync(helper, 0o755);
  }
  process.stdout.write(`terminal: staged node-pty (${mine.join(', ')})\n`);
}
