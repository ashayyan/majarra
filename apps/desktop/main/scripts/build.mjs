// Bundles Electron main, the sandboxed preload and the two workers into CommonJS files under dist/.
// A sandboxed preload cannot load workspace .ts sources or node_modules, so all are bundled.
import path from 'node:path';
import process from 'node:process';
import { build } from 'esbuild';
import { SHEET_WORKER } from './sheet-worker.mjs';

// P1-Q2: MAJARRA_E2E_BUILD=1 keeps the test-only FakeEngine script selector (MAJARRA_FAKE_SCRIPT).
// Any other build, the shipped one included, defines the gate as false and esbuild drops the code.
const e2e = process.env['MAJARRA_E2E_BUILD'] === '1';

const common = {
  bundle: true,
  platform: 'node',
  format: 'cjs',
  target: 'node22',
  external: ['electron'],
  outdir: 'dist',
  outExtension: { '.js': '.cjs' },
  logLevel: 'warning',
  define: { __MAJARRA_E2E__: JSON.stringify(e2e) },
  // Folds `false ? a : b`, so the dead branch and its import are tree-shaken. Names stay readable.
  minifySyntax: true,
};

await build({ ...common, entryPoints: { main: 'src/main.ts', preload: 'src/preload.ts' } });

// Each worker is one file beside main, which starts it by its path: the spreadsheets with their
// calculator, and the file search of a bot on an API key.
await build({ ...SHEET_WORKER, outdir: 'dist' });
await build({ ...common, entryPoints: { 'search-worker': path.join(import.meta.dirname, '../../../../packages/core/src/workspace-tools/search-worker.ts') } });

// P12-D2: the nightly real-site check of the bots' browser. Built only on request, to its own file,
// which electron-builder never packs (its files list names each file).
if (process.env['MAJARRA_SITE_CHECK_BUILD'] === '1') {
  await build({ ...common, entryPoints: { 'site-check': 'src/site-check/electron-entry.ts' } });
}
