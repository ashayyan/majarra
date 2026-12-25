// Writes the app icon files under build/ and the landing page's logo (site/assets/logo.svg) from
// src/app-icon.ts and src/icon-art.ts. Run after changing the art: `node scripts/make-icons.mjs`.
// test/app-icon.test.ts fails when the committed files and the code disagree, so they never drift.
import { Buffer } from 'node:buffer';
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.join(here, '..');
const out = process.argv[2] ? path.resolve(process.argv[2]) : path.join(root, 'build');

const bundled = await build({
  entryPoints: [path.join(root, 'src', 'app-icon.ts')],
  bundle: true,
  platform: 'node',
  format: 'esm',
  write: false,
  logLevel: 'warning',
});
const icon = await import(`data:text/javascript;base64,${Buffer.from(bundled.outputFiles[0].text).toString('base64')}`);

mkdirSync(path.join(out, 'icons'), { recursive: true });
writeFileSync(path.join(out, 'icon.png'), icon.appIconPng(1024));
writeFileSync(path.join(out, 'icon.ico'), icon.appIconIco());
writeFileSync(path.join(out, 'icon.icns'), icon.appIconIcns());
for (const size of icon.LINUX_SIZES) writeFileSync(path.join(out, 'icons', `${size}x${size}.png`), icon.appIconPng(size));
// Only the real run touches the landing page; a run into another folder keeps to it.
writeFileSync(process.argv[2] ? path.join(out, 'logo.svg') : path.join(root, '..', '..', '..', 'site', 'assets', 'logo.svg'), icon.markSvg());
process.stdout.write(`icons written to ${out}\n`);
