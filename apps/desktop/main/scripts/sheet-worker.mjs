// How the spreadsheets' worker is built: one file, with the calculator's wasm inside it.
import path from 'node:path';

export const SHEET_WORKER = {
  bundle: true,
  platform: 'node',
  format: 'cjs',
  target: 'node22',
  entryPoints: { 'sheet-worker': path.join(import.meta.dirname, '../../../../packages/core/src/sheets/sheet-worker.ts') },
  outExtension: { '.js': '.cjs' },
  loader: { '.wasm': 'binary' },
  // The calculator looks for its wasm beside itself only when it is given none.
  logOverride: { 'empty-import-meta': 'silent' },
  logLevel: 'warning',
};
