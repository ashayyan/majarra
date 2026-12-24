import { inflateSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { drawArt } from '../src/app-icon.js';
import { SUHAIL_ROWS, suhailPng } from '../src/tray-icon.js';

/** P5-B6: the tray icon is Suhail, drawn from the same art as the app icon (no image file shipped). */
function readPng(png: Buffer) {
  expect(png.subarray(0, 8)).toEqual(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
  let at = 8;
  const chunks: Record<string, Buffer[]> = {};
  while (at < png.length) {
    const length = png.readUInt32BE(at);
    const type = png.subarray(at + 4, at + 8).toString('ascii');
    (chunks[type] ??= []).push(png.subarray(at + 8, at + 8 + length));
    at += 12 + length;
  }
  const ihdr = chunks.IHDR?.[0];
  if (!ihdr) throw new Error('no IHDR');
  return { width: ihdr.readUInt32BE(0), height: ihdr.readUInt32BE(4), raw: inflateSync(Buffer.concat(chunks.IDAT ?? [])), types: Object.keys(chunks) };
}

describe('suhailPng (P5-B6)', () => {
  it('is a 16 px PNG, and 32 px at twice the scale', () => {
    for (const [scale, size] of [
      [1, 16],
      [2, 32],
    ] as const) {
      const { width, height, raw, types } = readPng(suhailPng(scale));
      expect([width, height]).toEqual([size, size]);
      expect(raw.length).toBe(size * (1 + size * 4));
      expect(types).toEqual(['IHDR', 'IDAT', 'IEND']);
    }
  });

  it('draws the star opaque and leaves the rest clear', () => {
    const { raw } = readPng(suhailPng(1));
    const alpha = (x: number, y: number) => raw[y * (1 + 16 * 4) + 1 + x * 4 + 3];
    expect(alpha(7, 7)).toBe(255);
    expect(alpha(0, 0)).toBe(0);
    expect(alpha(15, 15)).toBe(0);
  });

  it('is the same star as the app icon’s', () => {
    // At 32 px the icon draws the star pixel for pixel, its corner at (8, 8).
    const { grid, pixels } = drawArt('l');
    const { raw } = readPng(suhailPng(1));
    SUHAIL_ROWS.forEach((row, y) =>
      [...row].forEach((ch, x) => {
        if (ch === '.') return;
        const at = y * (1 + 16 * 4) + 1 + x * 4;
        expect([...raw.subarray(at, at + 3)], `${x},${y}`).toEqual(pixels[(y + 8) * grid + x + 8]);
      }),
    );
  });
});
