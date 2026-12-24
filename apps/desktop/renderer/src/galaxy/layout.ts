/**
 * Geometry of the galaxy home (P2-F1): the Sun in the middle, bots on tilted orbits, rooms as
 * dotted lines between their members. x grows to the right, everything is in CSS pixels. Pure:
 * tested without a DOM.
 */

/** Positions per turn: each orbit is worked out in 144 places (2.5 degrees); CSS glides between them. */
export const ORBIT_STEPS = 144;
/** One turn of the innermost orbit; outer ones are slower, as Kepler has it. */
export const INNER_PERIOD_MS = 72_000;
/** Comet flight: 12 steps over 3 s (BRAND.md §6). */
export const COMET_STEPS = 12;
export const COMET_STEP_MS = 250;
/** Room for a planet's name and state under it, in CSS px. */
const LABEL = 38;
/** Room round the Sun's centre that no planet enters. */
const SUN = 34;

export interface Ring {
  rx: number;
  ry: number;
  period: number;
}

export interface Slot {
  ring: number;
  /** Start angle in radians; 0 = inline-end, pi/2 = nearest the viewer. */
  phase: number;
}

export interface SkyGeometry {
  width: number;
  height: number;
  /** A planet's size, its glow and ring included. */
  planet: number;
  cx: number;
  cy: number;
  rings: Ring[];
  slots: Slot[];
}

export interface Point {
  x: number;
  y: number;
}

/** Planets are 80 px when the sky has room, else 52 px. */
export function planetSize(width: number, height: number): number {
  return width >= 620 && height >= 400 ? 80 : 52;
}

/** How many orbits n bots ride: one each up to four, then two to an orbit, opposite each other. */
export function ringCount(n: number): number {
  if (n <= 0) return 1;
  return n <= 4 ? n : Math.min(4, Math.ceil(n / 2));
}

export function skyGeometry(width: number, height: number, count: number): SkyGeometry {
  const w = Math.max(240, width);
  const h = Math.max(240, height);
  const planet = planetSize(w, h);
  const half = planet / 2;
  const top = half + 4;
  const bottom = h - 12 - half - LABEL;
  const cx = w / 2;
  const cy = (top + bottom) / 2;
  const ryMax = Math.max(40, (bottom - top) / 2);
  const rxMax = Math.max(60, w / 2 - half - (w < 480 ? 6 : 34));
  // Seen from just above the plane: flat when the sky is wide, rounder when it is tall.
  const ry = Math.min(ryMax, rxMax * (h > w ? 1 : 0.9));
  const rx = Math.min(rxMax, ry / 0.34);
  const tilt = ry / rx;

  const n = ringCount(count);
  const rx0 = n === 1 ? rx * 0.72 : Math.min(rx, Math.max(rx * 0.38, SUN + half + 10));
  const rings: Ring[] = Array.from({ length: n }, (_, k) => {
    const r = n === 1 ? rx0 : rx0 + ((rx - rx0) * k) / (n - 1);
    return { rx: r, ry: r * tilt, period: Math.round(INNER_PERIOD_MS * (r / rx0) ** 1.5) };
  });

  const slots: Slot[] = Array.from({ length: count }, (_, i) => {
    const ring = i % n;
    const twin = Math.floor(i / n);
    // Spread the first planets around the Sun (golden angle per orbit), a twin on the far side.
    return { ring, phase: 0.42 * Math.PI + ring * 2.4 + twin * Math.PI };
  });

  return { width: w, height: h, planet, cx, cy, rings, slots };
}

/** Steps an orbit has taken after `elapsed` ms. */
export const stepsAt = (ring: Ring, elapsed: number) => Math.floor((elapsed / ring.period) * ORBIT_STEPS);

/**
 * Where a bot is after `elapsed` ms of turning, on whole pixels so its name stays sharp. The near
 * side of each orbit runs from left to right (UX.md §1.6).
 */
export function bodyAt(g: SkyGeometry, slot: Slot, elapsed: number): Point {
  const ring = g.rings[slot.ring] ?? g.rings[0] ?? { rx: 0, ry: 0, period: INNER_PERIOD_MS };
  const theta = slot.phase - (2 * Math.PI * stepsAt(ring, elapsed)) / ORBIT_STEPS;
  return {
    x: Math.round(g.cx + ring.rx * Math.cos(theta)),
    y: Math.round(g.cy + ring.ry * Math.sin(theta)),
  };
}

/** Milliseconds until any orbit takes its next step. */
export function nextStepIn(g: SkyGeometry, elapsed: number): number {
  let wait = Infinity;
  for (const ring of g.rings) {
    const step = ring.period / ORBIT_STEPS;
    wait = Math.min(wait, step - (elapsed % step));
  }
  return wait;
}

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

/**
 * The night behind the orbits: a diagonal band of stars (the Milky Way, which the app is named
 * after) rising toward inline-end, and a few bright ones around it.
 */
export function skyStars(g: SkyGeometry): SkyStars {
  const { width: W, height: H } = g;
  const rand = seeded(Math.round(W) * 131 + Math.round(H));
  const dot = (x: number, y: number) => (y < 0 || y > H ? '' : `M${x.toFixed(1)} ${y.toFixed(1)}h0`);
  let haze = '';
  let dust = '';
  let bright = '';
  const grains = Math.round((W * H) / 900);
  for (let i = 0; i < grains; i++) {
    const u = rand();
    const v = (rand() + rand() + rand() - 1.5) / 1.5;
    const star = dot(u * W, H * (0.78 - 0.7 * u) + v * H * 0.34);
    if (rand() < 0.25) dust += star;
    else haze += star;
  }
  for (let i = 0; i < Math.max(8, grains / 14); i++) bright += dot(rand() * W, rand() * H);
  return { haze, dust, bright };
}
