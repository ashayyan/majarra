// Bundles the server runtime into one CommonJS file (dist/majarra-server.cjs) that runs on Node 24
// with nothing else installed. MAJARRA_SERVER_ROUNDTRIP=1 also builds the CI round trip client.
import process from 'node:process';
import { build } from 'esbuild';

const common = {
  bundle: true,
  platform: 'node',
  format: 'cjs',
  target: 'node24',
  outdir: 'dist',
  outExtension: { '.js': '.cjs' },
  logLevel: 'warning',
  minifySyntax: true,
  define: { __MAJARRA_SERVER_VERSION__: JSON.stringify(process.env['MAJARRA_SERVER_VERSION'] ?? '0.0.0') },
  // Core's voice service loads its speech engine only on the desktop.
  external: ['sherpa-onnx-node', 'electron'],
};

await build({ ...common, entryPoints: { 'majarra-server': 'src/cli.ts' } });

if (process.env['MAJARRA_SERVER_ROUNDTRIP'] === '1') {
  await build({ ...common, entryPoints: { roundtrip: 'scripts/roundtrip.ts' } });
}
