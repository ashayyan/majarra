/**
 * Geometry of the sky on Home: the person's sun in the middle, bots on tilted orbits around it, rooms
 * as dotted lines between their members. x grows to the right, everything is in CSS pixels. Pure:
 * tested without a DOM (test/skyClear.test.ts proves that nothing ever covers a name).
 */

/**
 * The whole sky turns as one, once in five minutes, in 720 steps; CSS glides between them. Were outer
 * orbits slower, two planets would sooner or later pass, and one would cover the other's name.
 */
export const ORBIT_STEPS = 720;
export const ORBIT_PERIOD_MS = 300_000;
export const ORBIT_STEP_MS = ORBIT_PERIOD_MS / ORBIT_STEPS;
/** Comet flight: 12 steps over 3 s (BRAND.md §6). */
export const COMET_STEPS = 12;
export const COMET_STEP_MS = 250;
/** The orbits lean a little, as if seen from off to one side. */
export const ORBIT_LEAN = -0.09;

/** How many lines a name may take under its planet. */
export type NameLines = 1 | 2;
/** The words under a planet: its name on one line of 20 px or two of 16, and its state. galaxy.css has the same. */
export const WORDS_HEIGHT: Readonly<Record<NameLines, number>> = { 1: 38, 2: 50 };
/** What a planet fills of its square, from the middle: ring and moons to the sides, light above, words below. */
export const PLANET_SIDE = 0.5;
export const PLANET_RISE = 0.37;
/** "You" under the sun: how far below the disc it starts, its height, and half its width. */
export const YOU_GAP = 6;
const YOU_HEIGHT = 20;
const YOU_HALF = 18;
/** Air between any two things in the sky, and between them and its edge. */
const AIR = 4;

export interface Ring {
  rx: number;
  ry: number;
}

export interface Slot {
  ring: number;
  /** Start angle in radians; 0 = inline-end, pi/2 = nearest the viewer. */
  phase: number;
  /** The planet's square, its glow and ring included: a little smaller on the inner orbits. */
  size: number;
}

export interface SkyGeometry {
  width: number;
  height: number;
  /** The largest planet's square. */
  planet: number;
  /** How wide a name may be before it is cut. */
  words: number;
  lines: NameLines;
  /** The sun's disc. */
  sun: number;
  cx: number;
  cy: number;
  rings: Ring[];
  slots: Slot[];
}

export interface Point {
  x: number;
  y: number;
}

/** Planets and names from roomy to tight; the first pair that never touches wins. */
const FITS: readonly (readonly [planet: number, words: number])[] = [
  [104, 150],
  [96, 150],
  [88, 150],
  [80, 140],
  [72, 130],
  [64, 120],
  [56, 108],
  [52, 100],
  [48, 96],
  [48, 88],
  [44, 92],
  [44, 84],
  [40, 84],
];
/** Wider names to try once the planets have their places. */
const WIDER = [150, 140, 130, 120] as const;
/** From this size down the orbits may come together; above it every bot keeps an orbit of its own. */
const CLOSE_FROM = 56;
/** How far apart the orbits lie: 1 from beside the sun to the edge, 0 all on the outermost. */
const SPREADS = [1, 0.8, 0.6, 0.4, 0.2, 0] as const;
/** From this size on a name has room; Home gives the sky more height until its planets are this big. */
const COMFORTABLE = 48;

/** Which orbit each place round the sun belongs to, for 1 to 8 bots; the second is for a tight sky. */
const ORDERS: Readonly<Record<number, readonly (readonly number[])[]>> = {
  1: [[0]],
  2: [[1, 0]],
  3: [[2, 0, 1]],
  4: [
    [2, 0, 3, 1],
    [0, 1, 0, 1],
  ],
  5: [
    [0, 1, 1, 2, 3],
    [0, 1, 0, 1, 1],
  ],
  6: [
    [0, 3, 1, 2, 2, 3],
    [0, 1, 0, 1, 0, 1],
  ],
  7: [
    [0, 2, 3, 1, 1, 2, 3],
    [0, 2, 1, 2, 1, 1, 2],
  ],
  8: [
    [0, 2, 1, 2, 1, 3, 0, 3],
    [0, 1, 0, 1, 0, 1, 0, 1],
  ],
};
const FIRST_PHASE = 0.42;

const orders = (count: number): readonly (readonly number[])[] => ORDERS[count] ?? [Array.from({ length: count }, (_, i) => i % 2)];

interface Try {
  width: number;
  height: number;
  count: number;
  planet: number;
  words: number;
  lines: NameLines;
  spread: number;
  order: readonly number[];
}

function build({ width, height, count, planet, words, lines, spread, order }: Try): SkyGeometry {
  const tall = WORDS_HEIGHT[lines];
  const sun = planet >= 64 ? 30 : 22;
  const top = AIR + PLANET_RISE * planet;
  const bottom = height - AIR - tall - PLANET_RISE * planet;
  const reach = Math.max(20, (bottom - top) / 2);
  const cos = Math.cos(ORBIT_LEAN);
  const sin = Math.sin(ORBIT_LEAN);
  const outer = Math.max(1, ...order);
  const alone = count <= 1;
  const sizeOn = (ring: number) => Math.round(planet * (alone ? 1 : 1 - 0.26 * spread * (1 - ring / outer)));

  // Seen from just above: flat when the sky is wide, rounder when it is tall. A leaning orbit rises by its lean too.
  const rx = Math.min(width / 2 - PLANET_SIDE * planet - AIR, reach * 3.2);
  const ry = Math.sqrt(Math.max(0, reach * reach - (rx * sin) ** 2)) / cos;
  // The innermost planet passes under "You" and over the sun with its words clear of both.
  const inner = sizeOn(0);
  const clearSun = Math.max(sun / 2 + YOU_GAP + YOU_HEIGHT + PLANET_RISE * inner, PLANET_RISE * inner + tall + sun / 2) + AIR;
  const ryIn = Math.min(ry, clearSun + rx * 0.02);
  const rxIn = Math.min(rx, Math.max(rx * 0.45, ryIn));
  const rings = Array.from({ length: outer + 1 }, (_, k): Ring => {
    const far = 1 - (alone ? 0.6 : 1 - k / outer) * spread;
    return { rx: rxIn + (rx - rxIn) * far, ry: ryIn + (ry - ryIn) * far };
  });
  return {
    width,
    height,
    planet,
    words,
    lines,
    sun,
    cx: width / 2,
    cy: (top + bottom) / 2,
    rings: alone || spread === 0 ? rings.slice(0, 1) : rings,
    slots: order.slice(0, count).map((ring, i) => ({
      ring: spread === 0 ? 0 : ring,
      phase: FIRST_PHASE + (2 * Math.PI * i) / count + (alone ? 2.2 : 0),
      size: sizeOn(ring),
    })),
  };
}

/** Whether nothing in this sky ever comes nearer than AIR to anything else, a whole turn long. */
function neverTouches(g: SkyGeometry): boolean {
  const n = g.slots.length;
  const tall = WORDS_HEIGHT[g.lines];
  const xs: number[] = [];
  const ys: number[] = [];
  const words: number[] = [];
  const half = g.words / 2;
  const disc = g.sun / 2 + AIR;
  const you = g.sun / 2 + YOU_GAP + YOU_HEIGHT + AIR;
  for (let step = 0; step < 120; step++) {
    for (let i = 0; i < n; i++) {
      const slot = g.slots[i] as Slot;
      const { x, y } = placeAt(g, slot, slot.phase - (2 * Math.PI * step) / 120);
      const at = x + wordsShift(g, x);
      const side = PLANET_SIDE * slot.size;
      const rise = PLANET_RISE * slot.size;
      const from = y + rise;
      if (y - rise < 0 || from + tall > g.height) return false;
      // The sun, and "You" under it.
      const dx = Math.abs(x - g.cx);
      if (dx < side + disc && y + rise > g.cy - disc && y - rise < g.cy + you) return false;
      if (Math.abs(at - g.cx) < half + YOU_HALF + AIR && from + tall > g.cy - disc && from < g.cy + you) return false;
      for (let j = 0; j < i; j++) {
        const other = g.slots[j] as Slot;
        const ox = xs[j] as number;
        const oy = ys[j] as number;
        const oat = words[j] as number;
        const oside = PLANET_SIDE * other.size;
        const orise = PLANET_RISE * other.size;
        const ofrom = oy + orise;
        if (Math.abs(x - ox) < side + oside + AIR && Math.abs(y - oy) < rise + orise + AIR) return false;
        if (Math.abs(at - oat) < g.words + AIR && Math.abs(from - ofrom) < tall + AIR) return false;
        if (Math.abs(x - oat) < side + half + AIR && y + rise + AIR > ofrom && y - rise - AIR < ofrom + tall) return false;
        if (Math.abs(ox - at) < oside + half + AIR && oy + orise + AIR > from && oy - orise - AIR < from + tall) return false;
      }
      xs[i] = x;
      ys[i] = y;
      words[i] = at;
    }
  }
  return true;
}

/** The roomiest sky of this size in which nothing ever touches, or null when there is none. */
function fit(width: number, height: number, count: number, lines: NameLines): SkyGeometry | null {
  for (const [planet, words] of FITS) {
    if (planet > height * 0.25 || words > width / 2) continue;
    for (const spread of SPREADS) {
      if (planet > CLOSE_FROM && spread < 0.4) continue;
      for (const order of orders(count)) {
        const g = build({ width, height, count, planet, words, lines, spread, order });
        if (!neverTouches(g)) continue;
        // Few bots leave air between them: their names may be wider than planets this big need.
        const wider = WIDER.filter((w) => w > words && w <= width / 2).map((w) => ({ ...g, words: w }));
        return wider.find(neverTouches) ?? g;
      }
    }
  }
  return null;
}

/** The sky for this many bots; with `lines` 2 it leaves room for names on two lines, where that fits. */
export function skyGeometry(width: number, height: number, count: number, lines: NameLines = 1): SkyGeometry {
  const w = Math.max(240, width);
  const h = Math.max(200, height);
  const [planet, words] = FITS[FITS.length - 1] as readonly [number, number];
  return (
    fit(w, h, count, lines) ??
    (lines === 2 ? skyGeometry(width, height, count) : build({ width: w, height: h, count, planet, words, lines, spread: 0, order: orders(count)[0] ?? [] }))
  );
}

/** What a letter of a name takes on average (14 px, half bold), a little on the safe side. */
const LETTER = 7.6;

/** Two lines once a name is longer than one line has room for. */
export const nameLines = (names: readonly string[], words: number): NameLines => (names.some((n) => n.length * LETTER > words) ? 2 : 1);

/** Home's sky is half the window, 430 px at most (340 when narrow); a crowded or narrow one gets the height its names need. */
export function skyHeight(width: number, windowHeight: number, count: number, lines: NameLines = 1): number {
  const w = Math.max(240, width);
  let height = Math.round(Math.min(w < 620 ? 340 : 430, Math.max(240, windowHeight / 2)));
  while (height < 480) {
    const g = fit(w, height, count, lines);
    if (g && g.planet >= COMFORTABLE) return height;
    height += 20;
  }
  return height;
}

function placeAt(g: SkyGeometry, slot: Slot, theta: number): Point {
  const ring = g.rings[slot.ring] ?? g.rings[0] ?? { rx: 0, ry: 0 };
  const x = ring.rx * Math.cos(theta);
  const y = ring.ry * Math.sin(theta);
  const cos = Math.cos(ORBIT_LEAN);
  const sin = Math.sin(ORBIT_LEAN);
  return { x: g.cx + x * cos - y * sin, y: g.cy + x * sin + y * cos };
}

/** How far a planet's words move in from under it, so the sky's edge never cuts them. */
export function wordsShift(g: Pick<SkyGeometry, 'width' | 'words'>, x: number): number {
  const half = g.words / 2 + AIR;
  return Math.max(half, Math.min(g.width - half, x)) - x;
}

/** Steps the sky has taken after `elapsed` ms. */
export const stepsAt = (elapsed: number) => Math.floor(elapsed / ORBIT_STEP_MS);

/**
 * Where a bot is after `elapsed` ms of turning, on whole pixels so its name stays sharp. The near
 * side of each orbit runs from left to right (UX.md §1.6).
 */
export function bodyAt(g: SkyGeometry, slot: Slot, elapsed: number): Point {
  const p = placeAt(g, slot, slot.phase - (2 * Math.PI * stepsAt(elapsed)) / ORBIT_STEPS);
  return { x: Math.round(p.x), y: Math.round(p.y) };
}

/** Milliseconds until the sky takes its next step. */
export const nextStepIn = (elapsed: number): number => ORBIT_STEP_MS - (elapsed % ORBIT_STEP_MS);

/** A room's line between two members, leaving the planets' own discs and some air clear at both ends. */
export function linkLine(a: Point, b: Point, clear: number): string {
  const len = Math.hypot(b.x - a.x, b.y - a.y);
  if (len <= 2 * clear) return '';
  const at = (d: number) => `${(a.x + ((b.x - a.x) * d) / len).toFixed(1)} ${(a.y + ((b.y - a.y) * d) / len).toFixed(1)}`;
  return `M${at(clear)}L${at(len - clear)}`;
}

/** Where the light comes from for a planet here: the Sun, y up, as the planet's shader takes it. */
export function sunFrom(g: SkyGeometry, p: Point): readonly [number, number] {
  const x = g.cx - p.x;
  const y = p.y - g.cy;
  const len = Math.hypot(x, y) || 1;
  return [x / len, y / len];
}

/** Comet position after `step` of COMET_STEPS between two points. */
export function cometAt(a: Point, b: Point, step: number): Point {
  const p = Math.min(COMET_STEPS, Math.max(0, step)) / COMET_STEPS;
  return { x: a.x + (b.x - a.x) * p, y: a.y + (b.y - a.y) * p };
}

/** Small seeded random numbers, so the same sky size always draws the same stars. */
function seeded(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Stars as path data of zero-length lines: a round line cap makes each a dot of the stroke's width. */
export interface SkyStars {
  /** The Milky Way's haze: many faint stars in a band across the sky (majarra). */
  haze: string;
  /** Its brighter grains. */
  dust: string;
  /** A few bright stars around it. */
  bright: string;
}

const SKY_SEED = 1405;

/**
 * The night behind the orbits: a diagonal band of stars (the Milky Way, which the app is named
 * after) rising toward inline-end, and a few bright ones around it. `fade` thins the stars out over
 * that many pixels at the top and the bottom, where the sky runs into the page. It is one sky at
 * every size: a star keeps its place in it, and a larger one only adds stars.
 */
export function skyStars({ width: W, height: H }: { width: number; height: number }, fade = 0): SkyStars {
  const dot = (x: number, y: number, faint: number) => {
    if (y < 0 || y > H || faint * fade > Math.min(y, H - y)) return '';
    return `M${x.toFixed(1)} ${y.toFixed(1)}h0`;
  };
  let haze = '';
  let dust = '';
  let bright = '';
  const grains = Math.round((W * H) / 900);
  const band = seeded(SKY_SEED);
  for (let i = 0; i < grains; i++) {
    const u = band();
    const v = (band() + band() + band() - 1.5) / 1.5;
    const star = dot(u * W, H * (0.78 - 0.7 * u) + v * H * 0.34, band());
    if (band() < 0.25) dust += star;
    else haze += star;
  }
  const around = seeded(SKY_SEED + 1);
  for (let i = 0; i < Math.max(8, grains / 14); i++) bright += dot(around() * W, around() * H, around());
  return { haze, dust, bright };
}
