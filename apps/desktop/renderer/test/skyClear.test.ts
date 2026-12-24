import { describe, expect, it } from 'vitest';
import { bodyAt, nameLines, ORBIT_STEP_MS, ORBIT_STEPS, skyGeometry, skyHeight, wordsShift, type SkyGeometry, type Slot } from '../src/galaxy/layout';
import { sheet } from './styleSheet';

/**
 * Nothing in the sky ever covers a name: not another planet, another name, the sun or "You". The boxes
 * here are measured from what is drawn (galaxy.css, planets/shader.ts), apart from the layout's own sums.
 */
interface Box {
  what: string;
  left: number;
  right: number;
  top: number;
  bottom: number;
}
const box = (what: string, x: number, y: number, halfWidth: number, up: number, down: number): Box => ({
  what,
  left: x - halfWidth,
  right: x + halfWidth,
  top: y - up,
  bottom: y + down,
});
const touch = (a: Box, b: Box) => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;

/** The body is a third of the square to each side; the ring, the moons and the light around it reach further. */
const DRAWN = { side: 0.49, rise: 0.36 };
/** The words start this far down the square, and are a 20 px line over an 18 px one. */
const WORDS = { from: 0.37, height: 38 };
/** A long name takes two lines of 16 px instead. */
const LONG_HEIGHT = 50;

function boxesOf(g: SkyGeometry, slot: Slot, i: number, x: number, y: number): [Box, Box] {
  const at = x + wordsShift(g, x);
  const from = WORDS.from * slot.size;
  return [
    box(`planet ${i}`, x, y, DRAWN.side * slot.size, DRAWN.rise * slot.size, DRAWN.rise * slot.size),
    box(`words ${i}`, at, y, g.words / 2, -from, from + (g.lines === 2 ? LONG_HEIGHT : WORDS.height)),
  ];
}

function firstClash(g: SkyGeometry): string | null {
  const sun = box('sun', g.cx, g.cy, g.sun / 2, g.sun / 2, g.sun / 2);
  const you = box('You', g.cx, g.cy, 15, -(g.sun / 2 + 6), g.sun / 2 + 26);
  for (let step = 0; step < ORBIT_STEPS; step += 2) {
    // Where each planet stands, and halfway to its next stand: it glides in a straight line.
    const now = g.slots.map((s) => bodyAt(g, s, step * ORBIT_STEP_MS));
    const next = g.slots.map((s) => bodyAt(g, s, (step + 1) * ORBIT_STEP_MS));
    for (const t of [0, 0.5]) {
      const all: Box[][] = g.slots.map((slot, i) => {
        const a = now[i] ?? { x: 0, y: 0 };
        const b = next[i] ?? a;
        return boxesOf(g, slot, i, a.x + (b.x - a.x) * t, a.y + (b.y - a.y) * t);
      });
      for (const [i, mine] of all.entries()) {
        for (const one of mine) {
          if (one.left < 0 || one.right > g.width || one.top < 0 || one.bottom > g.height) return `${one.what} leaves the sky at step ${step}`;
          for (const other of [sun, you, ...all.slice(i + 1).flat()]) if (touch(one, other)) return `${one.what} and ${other.what} at step ${step}`;
        }
      }
    }
  }
  return null;
}

/** The main surface beside the 268 px sidebar, or the whole window where that is a drawer. */
const surface = (window: number) => (window < 760 ? window : window - 276);
const WIDTHS = [360, 390, 640, 768, 1000, 1280, 1440, 1920];
const HEIGHTS = [360, 500, 640, 800, 900, 1080];

describe('the sky never covers a name', () => {
  it.each(WIDTHS)('%i px wide: 1 to 8 bots, short and tall windows, a whole turn', (window) => {
    const width = surface(window);
    for (const height of HEIGHTS) {
      for (let count = 1; count <= 8; count++) {
        const g = skyGeometry(width, skyHeight(width, height, count), count);
        expect(g.slots).toHaveLength(count);
        expect(firstClash(g), `${count} bots, ${window} by ${height}`).toBeNull();
      }
    }
  });

  it('gives long names two lines in a tight sky, still clear of everything', () => {
    for (const window of [360, 390, 640, 1000, 1440]) {
      const width = surface(window);
      for (let count = 1; count <= 8; count++) {
        for (const height of [360, 844]) {
          const g = skyGeometry(width, skyHeight(width, height, count, 2), count, 2);
          expect(g.lines, `${count} bots, ${window} by ${height}`).toBe(2);
          for (const slot of g.slots) expect(slot.size).toBeGreaterThanOrEqual(40);
          expect(firstClash(g), `${count} bots, ${window} by ${height}`).toBeNull();
        }
      }
    }
  });

  it('gives two lines only to a sky with a name that one line would cut', () => {
    expect(nameLines(['General', 'Researcher'], 84)).toBe(1);
    expect(nameLines(['General', 'Computer operator'], 84)).toBe(2);
    expect(nameLines(['General', 'Computer operator'], 150)).toBe(1);
  });

  it('holds beside a panel and at every width between', () => {
    for (let width = 320; width <= 1700; width += 23) {
      for (const count of [3, 8]) {
        expect(firstClash(skyGeometry(width, skyHeight(width, 800, count), count)), `${count} bots, ${width}`).toBeNull();
      }
    }
  });

  it('keeps names readable: planets are never small, and a state such as "Limit reached" fits', () => {
    for (const window of WIDTHS) {
      for (const height of HEIGHTS) {
        for (let count = 1; count <= 8; count++) {
          const width = surface(window);
          const g = skyGeometry(width, skyHeight(width, height, count), count);
          // Moons show from 40 px.
          for (const slot of g.slots) expect(slot.size).toBeGreaterThanOrEqual(40);
          expect(g.words).toBeGreaterThanOrEqual(84);
        }
      }
    }
  });

  it('measures the words as galaxy.css draws them', () => {
    const css = sheet('galaxy.css');
    expect(css).toMatch(/\.galaxy-words\s*{[^}]*inset-block-start: 87%/);
    expect(css).toMatch(/\.galaxy-planet-name\s*{[^}]*\/20px/);
    expect(css).toMatch(/\.galaxy-planet-state\s*{[^}]*\/18px/);
    expect(css).toMatch(/\.galaxy-sky\[data-lines='2'\] \.galaxy-planet-name\s*{[^}]*-webkit-line-clamp: 2;[^}]*line-height: 16px/);
    expect(css).toMatch(/\.galaxy-sun-name\s*{[^}]*inset-block-start: calc\(100% \+ 6px\)[^}]*\/20px/);
  });

  it('leaves the sky at half the window, 430 px at most, and gives a crowded narrow one more', () => {
    expect(skyHeight(1164, 900, 3)).toBe(430);
    expect(skyHeight(1004, 800, 3)).toBe(400);
    expect(skyHeight(390, 844, 3)).toBe(340);
    expect(skyHeight(390, 844, 8)).toBeGreaterThan(340);
    for (const width of WIDTHS) expect(skyHeight(surface(width), 360, 8)).toBeLessThanOrEqual(480);
  });
});
