// Draws the still pictures in src/planets/stills with the app's own painter: each planet at rest
// and in eclipse. They stand in until a planet is drawn, and stay on a PC whose graphics cannot
// draw one. Run after changing looks.ts, shader.ts or painter.ts: node scripts/bake-planets.mjs
/* global OffscreenCanvas, btoa, setTimeout -- the page has them */
import { Buffer } from 'node:buffer';
import { writeFile } from 'node:fs/promises';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';
import { chromium } from '@playwright/test';
import { createServer } from 'vite';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const server = await createServer({ root, logLevel: 'error', server: { host: '127.0.0.1', port: 0, strictPort: false } });
await server.listen();
const browser = await chromium.launch({ args: ['--enable-unsafe-swiftshader', '--use-angle=swiftshader'] });
try {
  const page = await browser.newPage();
  await page.route('**/bake.html', (route) => route.fulfill({ contentType: 'text/html', body: '<!doctype html><title>bake</title>' }));
  await page.goto(`${server.resolvedUrls.local[0]}bake.html`);
  const stills = await page.evaluate(async () => {
    const { Painter } = await import('/src/planets/painter.ts');
    const { PLANET_LOOKS } = await import('/src/planets/looks.ts');
    const painter = new Painter(() => undefined, () => undefined);
    while (painter.ready() === null) await new Promise((r) => setTimeout(r, 30));
    if (!painter.ready()) throw new Error('the shaders did not compile');
    const out = [];
    for (const [color, look] of Object.entries(PLANET_LOOKS)) {
      for (const eclipse of [0, 1]) {
        // Drawn at twice the size, so edges and rings stay clean.
        const big = painter.paint({ color, skin: null, spin: look.seed, eclipse, rest: 0, moons: [], sun: [-0.62, 0.55], pixels: 512 });
        const canvas = new OffscreenCanvas(256, 256);
        const c = canvas.getContext('2d');
        c.imageSmoothingQuality = 'high';
        c.drawImage(big, 0, 0, 256, 256);
        const bytes = new Uint8Array(await (await canvas.convertToBlob({ type: 'image/webp', quality: 0.86 })).arrayBuffer());
        out.push([`${color}${eclipse ? '-waiting' : ''}.webp`, btoa(String.fromCharCode(...bytes))]);
      }
    }
    return out;
  });
  for (const [name, data] of stills) await writeFile(path.join(root, 'src/planets/stills', name), Buffer.from(data, 'base64'));
  process.stdout.write(`${stills.length} pictures, ${Math.round(stills.reduce((n, [, d]) => n + d.length * 0.75, 0) / 1024)} KB\n`);
} finally {
  await browser.close();
  await server.close();
}
