// Bundles Electron main and the sandboxed preload into CommonJS files under dist/.
// A sandboxed preload cannot load workspace .ts sources or node_modules, so both are bundled.
import { build } from 'esbuild';

const common = {
  bundle: true,
  platform: 'node',
  format: 'cjs',
  target: 'node22',
  external: ['electron'],
  outdir: 'dist',
  outExtension: { '.js': '.cjs' },
  logLevel: 'warning',
};

await build({ ...common, entryPoints: { main: 'src/main.ts', preload: 'src/preload.ts' } });
