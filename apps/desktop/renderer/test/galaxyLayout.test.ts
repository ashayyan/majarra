import { describe, expect, it } from 'vitest';
import {
  bodyAt,
  cometAt,
  COMET_STEPS,
  linkDots,
  nextStepIn,
  ORBIT_STEPS,
  orbitDots,
  ringCount,
  skyGeometry,
  skyStars,
} from '../src/galaxy/layout';

const SIZES = [
  [760, 440],
  [540, 230],
  [300, 460],
  [1000, 600],
] as const;

describe('P2-F1 galaxy geometry', () => {
  it('rides up to four orbits, two planets to an orbit past four', () => {
    expect([0, 1, 3, 4, 5, 8].map(ringCount)).toEqual([1, 1, 3, 4, 3, 4]);
  });

  it('puts every planet on the pixel grid and inside the sky, at every size and step', () => {
    for (const [w, h] of SIZES) {
      for (let n = 1; n <= 8; n++) {
        const g = skyGeometry(w, h, n);
        for (const slot of g.slots) {
          for (const elapsed of [0, 7_000, 61_000, 333_000]) {
            const p = bodyAt(g, slot, elapsed);
            expect(p.x % g.s).toBe(0);
            expect(p.y % g.s).toBe(0);
            expect(p.x).toBeGreaterThanOrEqual(12 * g.s);
            expect(p.x).toBeLessThanOrEqual(w - 12 * g.s);
            expect(p.y).toBeGreaterThanOrEqual(12 * g.s);
            expect(p.y).toBeLessThan(h);
          }
        }
      }
    }
  });

  it('moves in steps: nothing changes between steps, and the near side turns toward inline-end', () => {
    const g = skyGeometry(760, 440, 1);
    const slot = { ring: 0, phase: Math.PI / 2 }; // nearest the viewer
    const ring = g.rings[0];
    if (!ring) throw new Error('no ring');
    const step = ring.period / ORBIT_STEPS;
    expect(bodyAt(g, slot, step - 1)).toEqual(bodyAt(g, slot, 0));
    const later = bodyAt(g, slot, step * 6);
    expect(later.x).toBeGreaterThan(bodyAt(g, slot, 0).x);
    expect(nextStepIn(g, step - 10)).toBeCloseTo(10, 5);
  });

  it('outer orbits are slower, as Kepler has it', () => {
    const g = skyGeometry(760, 440, 4);
    const periods = g.rings.map((r) => r.period);
    expect([...periods].sort((a, b) => a - b)).toEqual(periods);
    expect(new Set(periods).size).toBe(4);
  });

  it('draws orbits and links as single art pixels', () => {
    const g = skyGeometry(760, 440, 3);
    const { far, near } = orbitDots(g);
    expect(far.length).toBeGreaterThan(0);
    expect(near.length).toBeGreaterThan(0);
    expect(`${far}${near}`).toMatch(/^(M-?\d+ -?\d+h1v1h-1z)+$/);
    const link = linkDots({ x: 0, y: 0 }, { x: 300, y: 0 }, 3);
    expect(link).toMatch(/^(M\d+ 0h1v1h-1z)+$/);
    // The planets' own discs stay clear.
    expect(link.startsWith('M10 0')).toBe(true);
  });

  it('flies a comet in 12 whole steps from one planet to the other', () => {
    const a = { x: 0, y: 0 };
    const b = { x: 120, y: 60 };
    expect(cometAt(a, b, 0, 3)).toEqual(a);
    expect(cometAt(a, b, COMET_STEPS, 3)).toEqual(b);
    expect(cometAt(a, b, 6, 3)).toEqual({ x: 60, y: 30 });
  });

  it('draws the same Milky Way for the same sky, none of it on the dunes', () => {
    const g = skyGeometry(760, 440, 3);
    expect(skyStars(g)).toEqual(skyStars(g));
    const ys = [...`${skyStars(g).haze}${skyStars(g).dust}`.matchAll(/M\d+ (\d+)/g)].map((m) => Number(m[1]));
    expect(Math.max(...ys)).toBeLessThan(440 / g.s - 16 * 0.9);
  });
});
