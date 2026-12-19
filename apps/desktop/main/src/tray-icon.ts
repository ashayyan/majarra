import { encodePng } from './png.js';
import { jeemArt } from './app-icon.js';

/**
 * The tray icon, the Ember mark: the jeem's bowl around its ember, the same silhouette as the app
 * icon (see app-icon.ts), drawn straight onto a transparent 16 px canvas — a tray icon carries no
 * tile — as a PNG Electron's nativeImage reads. No native module, no file on disk.
 */
const CANVAS = 16;

/** The mark as an RGBA PNG, 16 px per side times `scale` (1 or 2 for the tray's two densities). */
export function trayPng(scale: 1 | 2 = 1): Buffer {
  const size = CANVAS * scale;
  const art = jeemArt(CANVAS, 1);
  const rgba = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const c = art[Math.floor(y / scale) * CANVAS + Math.floor(x / scale)];
      if (!c) continue;
      const at = (y * size + x) * 4;
      rgba[at] = c[0];
      rgba[at + 1] = c[1];
      rgba[at + 2] = c[2];
      rgba[at + 3] = 255;
    }
  }
  return encodePng(rgba, size, size);
}
