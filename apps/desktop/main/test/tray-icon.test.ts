import { inflateSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { appIconPng } from '../src/app-icon.js';
import { drawMark, type Mark } from '../src/icon-art.js';
import { TRAY_SCALES, trayMark, trayPng } from '../src/tray-icon.js';

/** P5-B6: the tray icon is the app's own mark, and changes shape with what goes on (no image file shipped). */
const MARKS: readonly Mark[] = ['rest', 'working', 'paused', 'needs-you'];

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

/** The mark without its colours: which pixels are clearly lighter than the night tile. */
function shape(size: number, mark: Mark): boolean[] {
  const rgba = drawMark(size, mark);
  return Array.from({ length: size * size }, (_, i) => 0.299 * (rgba[i * 4] ?? 0) + 0.587 * (rgba[i * 4 + 1] ?? 0) + 0.114 * (rgba[i * 4 + 2] ?? 0) > 110);
}

describe('trayPng (P5-B6)', () => {
  it('is a PNG for each scale Windows shows the tray at: 100, 125, 150 and 200 percent', () => {
    expect(TRAY_SCALES.map((s) => [s.scaleFactor, s.size])).toEqual([
      [1, 16],
      [1.25, 20],
      [1.5, 24],
      [2, 32],
    ]);
    for (const { size } of TRAY_SCALES) {
      for (const mark of MARKS) {
        const { width, height, raw, types } = readPng(trayPng(mark, size));
        expect([width, height]).toEqual([size, size]);
        expect(raw.length).toBe(size * (1 + size * 4));
        expect(types).toEqual(['IHDR', 'IDAT', 'IEND']);
      }
    }
  });

  it('at rest is the app icon itself', () => {
    for (const { size } of TRAY_SCALES) expect(trayPng('rest', size).equals(appIconPng(size))).toBe(true);
  });

  it('tells its states apart by shape, not only by colour, at every size', () => {
    for (const { size } of TRAY_SCALES) {
      const shapes = MARKS.map((mark) => shape(size, mark));
      for (let a = 0; a < shapes.length; a++) {
        for (let b = a + 1; b < shapes.length; b++) {
          const differ = shapes[a]?.filter((on, i) => on !== shapes[b]?.[i]).length ?? 0;
          expect(differ / (size * size), `${MARKS[a]} and ${MARKS[b]} at ${size} px`).toBeGreaterThan(0.03);
        }
      }
    }
  });

  it('shows work clearly beside rest, the two states seen most, also at 16 and 20 px', () => {
    for (const { size } of TRAY_SCALES) {
      const [rest, working] = [shape(size, 'rest'), shape(size, 'working')];
      expect(rest.filter((on, i) => on !== working[i]).length / (size * size), `${size} px`).toBeGreaterThan(0.15);
    }
  });
});

describe('trayMark', () => {
  const calm = { waiting: 0, chats: 0, routines: 0, paused: false };
  it('puts a question first, then work, then the pause', () => {
    expect(trayMark(calm)).toBe('rest');
    expect(trayMark({ ...calm, paused: true })).toBe('paused');
    expect(trayMark({ ...calm, paused: true, chats: 1 })).toBe('working');
    expect(trayMark({ ...calm, routines: 1 })).toBe('working');
    expect(trayMark({ waiting: 1, chats: 3, routines: 1, paused: true })).toBe('needs-you');
  });
});
