import { encodePng } from './png.js';

/**
 * P5-B6: the tray icon. The repo ships no image file for the app, so the icon is drawn here from
 * Suhail's pixel art (the logo mark's sun, BRAND.md §2, §5): the same 15x15 rows as the renderer's
 * sprites/art.ts STAR (a test keeps them equal), on a 16 px canvas, as a PNG Electron's nativeImage
 * reads. No native module, no file on disk.
 */
export const SUHAIL_ROWS = Object.freeze([
  '.......#.......',
  '.......#.......',
  '......###......',
  '......#o#......',
  '.....##o##.....',
  '....##ooo##....',
  '..###ooHoo###..',
  '####ooHHHoo####',
  '..###ooHoo###..',
  '....##ooo##....',
  '.....##o##.....',
  '......#o#......',
  '......###......',
  '.......#.......',
  '.......#.......',
] as const);

/** tokens.css: --art-gold, --art-gold-hi, --art-canopus. */
const COLOURS: Readonly<Record<string, readonly [number, number, number]>> = {
  '#': [0xe8, 0xb0, 0x4b],
  o: [0xf6, 0xd5, 0x8a],
  H: [0xff, 0xf4, 0xd6],
};

const CANVAS = 16;

/** Suhail as an RGBA PNG, 16 px per side times `scale` (1 or 2 for the tray's two densities). */
export function suhailPng(scale: 1 | 2 = 1): Buffer {
  const size = CANVAS * scale;
  const rgba = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++) {
    const row = SUHAIL_ROWS[Math.floor(y / scale)] ?? '';
    for (let x = 0; x < size; x++) {
      const colour = COLOURS[row[Math.floor(x / scale)] ?? '.'];
      if (!colour) continue;
      const at = (y * size + x) * 4;
      rgba[at] = colour[0];
      rgba[at + 1] = colour[1];
      rgba[at + 2] = colour[2];
      rgba[at + 3] = 255;
    }
  }
  return encodePng(rgba, size, size);
}
