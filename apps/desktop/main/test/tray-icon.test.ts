import { inflateSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { trayPng } from '../src/tray-icon.js';

/** The tray icon is the Ember jeem mark on a transparent canvas (no image file shipped). */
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

describe('trayPng', () => {
  it('is a 16 px PNG, and 32 px at twice the scale', () => {
    for (const [scale, size] of [
      [1, 16],
      [2, 32],
    ] as const) {
      const { width, height, raw, types } = readPng(trayPng(scale));
      expect([width, height]).toEqual([size, size]);
      expect(raw.length).toBe(size * (1 + size * 4));
      expect(types).toEqual(['IHDR', 'IDAT', 'IEND']);
    }
  });

  it('draws the mark opaque and leaves the corners clear', () => {
    const { raw } = readPng(trayPng(1));
    const alpha = (x: number, y: number) => raw[y * (1 + 16 * 4) + 1 + x * 4 + 3];
    expect(alpha(8, 8)).toBe(255);
    expect(alpha(0, 0)).toBe(0);
    expect(alpha(15, 15)).toBe(0);
    expect(alpha(0, 15)).toBe(0);
    expect(alpha(15, 0)).toBe(0);
  });

  it("carries the jeem's orange and the ember's gold at 16 px", () => {
    const { raw } = readPng(trayPng(1));
    let orange = 0;
    let gold = 0;
    for (let y = 0; y < 16; y++) {
      for (let x = 0; x < 16; x++) {
        const at = y * (1 + 16 * 4) + 1 + x * 4;
        const [r = 0, g = 0, b = 0, a = 0] = [raw[at], raw[at + 1], raw[at + 2], raw[at + 3]];
        if (a !== 255) continue;
        // The stroke and its lit rim are the jeem's oranges; the ember alone is gold.
        if (r > 0xe0 && g > 0x30 && g < 0xa0 && b < 0x70) orange++;
        if (r === 0xff && g === 0xc4 && b === 0x6b) gold++;
      }
    }
    expect(orange).toBeGreaterThan(40);
    expect(gold).toBeGreaterThan(0);
  });
});
