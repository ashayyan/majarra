import { describe, expect, it } from 'vitest';
import {
  bodyAt,
  cometAt,
  COMET_STEPS,
  linkLine,
  nextStepIn,
  ORBIT_STEP_MS,
  ORBIT_STEPS,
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
  it('gives every bot a place on at most four orbits', () => {
    for (let n = 0; n <= 8; n++) {
      const g = skyGeometry(1164, 430, n);
      expect(g.slots).toHaveLength(n);
      expect(g.rings.length).toBeLessThanOrEqual(4);
      for (const slot of g.slots) expect(g.rings[slot.ring]).toBeDefined();
    }
  });

  it('keeps every planet inside the sky, on whole pixels so its name stays sharp, at every size and step', () => {
    for (const [w, h] of SIZES) {
      for (let n = 1; n <= 8; n++) {
        const g = skyGeometry(w, h, n);
        for (const slot of g.slots) {
          for (const elapsed of [0, 7_000, 61_000, 333_000]) {
            const p = bodyAt(g, slot, elapsed);
            expect([p.x, p.y].every(Number.isInteger)).toBe(true);
            expect(p.x).toBeGreaterThanOrEqual(slot.size / 2);
            expect(p.x).toBeLessThanOrEqual(w - slot.size / 2);
            expect(p.y).toBeGreaterThanOrEqual(slot.size / 3);
            expect(p.y).toBeLessThan(h);
          }
        }
      }
    }
  });

  it('moves in steps: nothing changes between steps, and the near side turns toward inline-end', () => {
    const g = skyGeometry(760, 440, 1);
    const slot = { ring: 0, phase: Math.PI / 2, size: 60 }; // nearest the viewer
    expect(bodyAt(g, slot, ORBIT_STEP_MS - 1)).toEqual(bodyAt(g, slot, 0));
    expect(bodyAt(g, slot, ORBIT_STEP_MS * 20).x).toBeGreaterThan(bodyAt(g, slot, 0).x);
    expect(nextStepIn(ORBIT_STEP_MS - 10)).toBeCloseTo(10, 5);
  });

  it('turns as one: after a whole turn every bot is where it began, so none ever passes another', () => {
    const g = skyGeometry(1164, 430, 8);
    for (const slot of g.slots) expect(bodyAt(g, slot, ORBIT_STEP_MS * ORBIT_STEPS)).toEqual(bodyAt(g, slot, 0));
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

  it('keeps every star at its place of the sky while the window is resized', () => {
    const places = ({ width, height }: { width: number; height: number }) => {
      const { haze, dust, bright } = skyStars({ width, height });
      return [haze, dust, bright].map((d) => [...d.matchAll(/M([\d.]+) ([\d.]+)h0/g)].map((m) => [Number(m[1]) / width, Number(m[2]) / height]));
    };
    const small = places({ width: 1000, height: 440 });
    const wide = places({ width: 1012, height: 452 });
    small.forEach((stars, layer) => {
      expect(stars.length).toBeGreaterThan(5);
      stars.forEach(([x = 0, y = 0], i) => {
        expect(wide[layer]?.[i]?.[0]).toBeCloseTo(x, 3);
        expect(wide[layer]?.[i]?.[1]).toBeCloseTo(y, 3);
      });
    });
  });

  it('thins the stars out where the sky runs into the page', () => {
    const near = (d: string) => [...d.matchAll(/M[\d.]+ ([\d.]+)h0/g)].filter((m) => Number(m[1]) > 400 || Number(m[1]) < 40).length;
    const sky = { width: 1164, height: 440 };
    expect(near(skyStars(sky, 60).haze)).toBeLessThan(near(skyStars(sky).haze) * 0.6);
  });
});
