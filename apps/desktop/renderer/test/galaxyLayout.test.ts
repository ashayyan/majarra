import { describe, expect, it } from 'vitest';
import {
  cometMidpoint,
  linkDots,
  PLANET_FRAME,
  skyGeometry,
  skyStars,
} from '../src/galaxy/layout';

const SIZES = [
  [760, 440],
  [540, 230],
  [300, 460],
  [300, 240],
  [240, 210],
  [1000, 600],
] as const;

describe('P2-F1 galaxy geometry', () => {
  it('allocates no planet slots when the sky is empty', () => {
    expect(skyGeometry(760, 440, 0).slots).toEqual([]);
  });

  it('puts every planet on the pixel grid and inside the sky, at every size', () => {
    for (const [w, h] of SIZES) {
      for (let n = 1; n <= 8; n++) {
        const g = skyGeometry(w, h, n);
        for (const p of g.slots) {
          expect(p.x % g.s).toBe(0);
          expect(p.y % g.s).toBe(0);
          expect(p.x).toBeGreaterThanOrEqual(12 * g.s);
          expect(p.x).toBeLessThanOrEqual(w - 12 * g.s);
          expect(p.y).toBeGreaterThanOrEqual(12 * g.s);
          expect(p.y).toBeLessThan(h);
        }
      }
    }
  });

  it('keeps fixed targets from overlapping, including on compact skies', () => {
    for (const [w, h] of SIZES) {
      for (let n = 2; n <= 8; n++) {
        const g = skyGeometry(w, h, n);
        const size = PLANET_FRAME * g.s;
        for (const [i, a] of g.slots.entries()) {
          for (const b of g.slots.slice(i + 1)) {
            expect(Math.abs(a.x - b.x) >= size || Math.abs(a.y - b.y) >= size).toBe(true);
          }
        }
      }
    }
  });

  it('draws room links as single art pixels', () => {
    const link = linkDots({ x: 0, y: 0 }, { x: 300, y: 0 }, 3);
    expect(link).toMatch(/^(M\d+ 0h1v1h-1z)+$/);
    // The planets' own discs stay clear.
    expect(link.startsWith('M10 0')).toBe(true);
  });

  it('rests a still comet on the pixel grid halfway between its endpoints', () => {
    const a = { x: 0, y: 0 };
    const b = { x: 120, y: 60 };
    expect(cometMidpoint(a, b, 3)).toEqual({ x: 60, y: 30 });
  });

  it('draws the same Milky Way for the same sky, none of it on the dunes', () => {
    const g = skyGeometry(760, 440, 3);
    expect(skyStars(g)).toEqual(skyStars(g));
    const ys = [...`${skyStars(g).haze}${skyStars(g).dust}`.matchAll(/M\d+ (\d+)/g)].map((m) => Number(m[1]));
    expect(Math.max(...ys)).toBeLessThan(440 / g.s - 16 * 0.9);
  });
});
