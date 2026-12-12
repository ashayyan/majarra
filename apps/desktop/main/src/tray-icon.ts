import { deflateSync } from 'node:zlib';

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

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(bytes: Buffer): number {
  let c = 0xffffffff;
  for (const b of bytes) c = (CRC_TABLE[(c ^ b) & 0xff] ?? 0) ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type: string, data: Buffer): Buffer {
  const head = Buffer.alloc(8);
  head.writeUInt32BE(data.length, 0);
  head.write(type, 4, 'ascii');
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(Buffer.concat([head.subarray(4), data])), 0);
  return Buffer.concat([head, data, crc]);
}

/** Suhail as an RGBA PNG, 16 px per side times `scale` (1 or 2 for the tray's two densities). */
export function suhailPng(scale: 1 | 2 = 1): Buffer {
  const size = CANVAS * scale;
  const stride = 1 + size * 4;
  const raw = Buffer.alloc(size * stride);
  for (let y = 0; y < size; y++) {
    const row = SUHAIL_ROWS[Math.floor(y / scale)] ?? '';
    for (let x = 0; x < size; x++) {
      const colour = COLOURS[row[Math.floor(x / scale)] ?? '.'];
      if (!colour) continue;
      const at = y * stride + 1 + x * 4;
      raw[at] = colour[0];
      raw[at + 1] = colour[1];
      raw[at + 2] = colour[2];
      raw[at + 3] = 255;
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(raw)),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}
