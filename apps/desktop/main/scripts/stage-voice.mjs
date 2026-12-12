// P12-B3: copies the speech engine (sherpa-onnx-node and its native package for each chip) to
// build-native/<arch>/node_modules, which electron-builder puts in resources/voice, outside the
// asar because it is native. Main loads it from there only when someone first speaks. A chip whose
// native package is not installed gets an empty folder: voice then shows as not available.
import { cpSync, existsSync, mkdirSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import process from 'node:process';

const here = path.resolve(import.meta.dirname, '..');
const out = path.join(here, 'build-native');
const require = createRequire(path.join(here, 'package.json'));
const node = realpathSync(path.dirname(require.resolve('sherpa-onnx-node/package.json')));
const platform = process.platform === 'win32' ? 'win' : process.platform;

rmSync(out, { recursive: true, force: true });
for (const arch of ['x64', 'arm64']) {
  const modules = path.join(out, arch, 'node_modules');
  mkdirSync(modules, { recursive: true });
  // The native package sits next to sherpa-onnx-node in pnpm's store folder.
  const nativeName = `sherpa-onnx-${platform}-${arch}`;
  const native = path.join(path.dirname(node), nativeName);
  if (!existsSync(path.join(native, 'sherpa-onnx.node'))) {
    writeFileSync(path.join(out, arch, 'README.txt'), `No speech engine for ${platform}-${arch} in this build.\n`);
    continue;
  }
  cpSync(node, path.join(modules, 'sherpa-onnx-node'), {
    recursive: true,
    dereference: true,
    filter: (src) => !src.slice(node.length).split(path.sep).includes('node_modules'),
  });
  cpSync(native, path.join(modules, nativeName), { recursive: true, dereference: true });
  process.stdout.write(`voice: staged ${nativeName} (${readdirSync(path.join(modules, nativeName)).length} files)\n`);
}
