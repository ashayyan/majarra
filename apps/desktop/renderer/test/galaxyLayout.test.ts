import { describe, expect, it } from 'vitest';
import {
  bodyAt,
  cometAt,
  COMET_STEPS,
  linkLine,
  nextStepIn,
  ORBIT_STEPS,
  ringCount,
  skyGeometry,
  skyStars,
  sunFrom,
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

  it('keeps every planet inside the sky, on whole pixels so its name stays sharp, at every size and step', () => {
    for (const [w, h] of SIZES) {
      for (let n = 1; n <= 8; n++) {
        const g = skyGeometry(w, h, n);
        for (const slot of g.slots) {
          for (const elapsed of [0, 7_000, 61_000, 333_000]) {
            const p = bodyAt(g, slot, elapsed);
            expect([p.x, p.y].every(Number.isInteger)).toBe(true);
            expect(p.x).toBeGreaterThanOrEqual(g.planet / 2);
            expect(p.x).toBeLessThanOrEqual(w - g.planet / 2);
            expect(p.y).toBeGreaterThanOrEqual(g.planet / 2);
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

  it('links two planets edge to edge, and not at all when they touch', () => {
    // The planets' own discs stay clear.
    expect(linkLine({ x: 0, y: 0 }, { x: 300, y: 0 }, 30)).toBe('M30.0 0.0L270.0 0.0');
    expect(linkLine({ x: 0, y: 0 }, { x: 50, y: 0 }, 30)).toBe('');
  });

  it('flies a comet in 12 whole steps from one planet to the other', () => {
    const a = { x: 0, y: 0 };
    const b = { x: 120, y: 60 };
    expect(cometAt(a, b, 0)).toEqual(a);
    expect(cometAt(a, b, COMET_STEPS)).toEqual(b);
    expect(cometAt(a, b, 6)).toEqual({ x: 60, y: 30 });
  });

  it('lights every planet from the Sun, y up as its shader reads it', () => {
    const g = skyGeometry(760, 440, 1);
    expect(sunFrom(g, { x: g.cx + 100, y: g.cy })).toEqual([-1, 0]);
    expect(sunFrom(g, { x: g.cx, y: g.cy + 100 })).toEqual([0, 1]);
  });

  it('draws the same Milky Way for the same sky, all of it inside', () => {
    const g = skyGeometry(760, 440, 3);
    expect(skyStars(g)).toEqual(skyStars(g));
    const { haze, dust, bright } = skyStars(g);
    const ys = [...`${haze}${dust}${bright}`.matchAll(/M[\d.]+ ([\d.]+)h0/g)].map((m) => Number(m[1]));
    expect(ys.length).toBeGreaterThan(100);
    expect(Math.min(...ys)).toBeGreaterThanOrEqual(0);
    expect(Math.max(...ys)).toBeLessThanOrEqual(440);
  });
});
