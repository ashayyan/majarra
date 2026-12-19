/**
 * Geometry of the galaxy home (P2-F1): the Sun in the middle, bots on tilted stepped orbits,
 * rooms as dotted lines between their members. Everything is in inline coordinates (x grows
 * toward inline-end), so the same numbers draw Arabic mirrored by CSS, and every point lands on
 * the art-pixel grid (BRAND.md §5: one art pixel is `s` CSS px). Pure: tested without a DOM.
 */

/** Planet frame in art px (Planet sprite: 16x16 body in a 24x24 frame). */
export const PLANET_FRAME = 24;
/** Positions per turn: each orbit moves in 144 steps (2.5 degrees), never smoothly. */
export const ORBIT_STEPS = 144;
/** One turn of the innermost orbit; outer ones are slower, as Kepler has it. */
export const INNER_PERIOD_MS = 72_000;
/** Comet flight: 12 steps over 3 s (BRAND.md §6). */
export const COMET_STEPS = 12;
export const COMET_STEP_MS = 250;
/** Room for a planet's name and state under it, in CSS px. */
const LABEL = 38;
/** Dune band height in art px (Dunes sprite). */
export const DUNE_ART = 16;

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
  /** CSS px per art px. */
  s: 2 | 3;
  cx: number;
  cy: number;
  rings: Ring[];
  slots: Slot[];
}

export interface Point {
  x: number;
  y: number;
}

const snap = (v: number, s: number) => Math.round(v / s) * s;

/** Art scale for a sky of this size: planets 72 px when there is room, else 48 px. */
export function skyScale(width: number, height: number): 2 | 3 {
  return width >= 620 && height >= 400 ? 3 : 2;
}

/** How many orbits n bots ride: one each up to four, then two to an orbit, opposite each other. */
export function ringCount(n: number): number {
  if (n <= 0) return 1;
  return n <= 4 ? n : Math.min(4, Math.ceil(n / 2));
}

export function skyGeometry(width: number, height: number, count: number): SkyGeometry {
  const w = Math.max(240, width);
  const h = Math.max(240, height);
  const s = skyScale(w, h);
  const half = (PLANET_FRAME / 2) * s;
  const top = half + 4;
  const bottom = h - Math.round(DUNE_ART * (s + 1) * 0.55) - half - LABEL;
  const cx = snap(w / 2, s);
  const cy = snap((top + bottom) / 2, s);
  const ryMax = Math.max(40, (bottom - top) / 2);
  const rxMax = Math.max(60, w / 2 - half - (w < 480 ? 6 : 34));
  // Seen from just above the plane: flat when the sky is wide, rounder when it is tall.
  const ry = Math.min(ryMax, rxMax * (h > w ? 1 : 0.9));
  const rx = Math.min(rxMax, ry / 0.34);
  const tilt = ry / rx;

  const n = ringCount(count);
  const sun = (15 * (s + 1)) / 2;
  // The innermost ring keeps a clear gap around the Sun's disc and corona, not just its edge.
  const clear = sun + half + 26;
  const rx0 = n === 1 ? Math.min(rx, Math.max(rx * 0.72, clear)) : Math.min(rx, Math.max(rx * 0.38, clear));
  const rings: Ring[] = Array.from({ length: n }, (_, k) => {
    const r = n === 1 ? rx0 : rx0 + ((rx - rx0) * k) / (n - 1);
    return { rx: snap(r, s), ry: snap(r * tilt, s), period: Math.round(INNER_PERIOD_MS * (r / rx0) ** 1.5) };
  });

  const slots: Slot[] = Array.from({ length: count }, (_, i) => {
    const ring = i % n;
    const twin = Math.floor(i / n);
    // Spread the first planets around the Sun (golden angle per orbit), a twin on the far side.
    return { ring, phase: 0.42 * Math.PI + ring * 2.4 + twin * Math.PI };
  });

  return { width: w, height: h, s, cx, cy, rings, slots };
}

/** Steps an orbit has taken after `elapsed` ms. */
export const stepsAt = (ring: Ring, elapsed: number) => Math.floor((elapsed / ring.period) * ORBIT_STEPS);

/**
 * Where a bot is after `elapsed` ms of turning. The near side of each orbit runs from
 * inline-start to inline-end, so the sky turns with the reading direction (UX.md §1.6).
 */
export function bodyAt(g: SkyGeometry, slot: Slot, elapsed: number): Point {
  const ring = g.rings[slot.ring] ?? g.rings[0] ?? { rx: 0, ry: 0, period: INNER_PERIOD_MS };
  const theta = slot.phase - (2 * Math.PI * stepsAt(ring, elapsed)) / ORBIT_STEPS;
  return {
    x: snap(g.cx + ring.rx * Math.cos(theta), g.s),
    y: snap(g.cy + ring.ry * Math.sin(theta), g.s),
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

const dot = (x: number, y: number) => `M${x} ${y}h1v1h-1z`;

/**
 * Dotted orbit lines in art px, split into the far half (behind the Sun, drawn fainter) and the
 * near half. One dot about every 3 art px, no two on the same pixel.
 */
export function orbitDots(g: SkyGeometry): { far: string; near: string } {
  const seen = new Set<string>();
  let far = '';
  let near = '';
  for (const ring of g.rings) {
    const a = ring.rx / g.s;
    const b = ring.ry / g.s;
    const perimeter = Math.PI * (3 * (a + b) - Math.sqrt((3 * a + b) * (a + 3 * b)));
    const n = Math.max(24, Math.round(perimeter / 3));
    for (let i = 0; i < n; i++) {
      const t = (2 * Math.PI * i) / n;
      const x = Math.round(g.cx / g.s + a * Math.cos(t));
      const y = Math.round(g.cy / g.s + b * Math.sin(t));
      const key = `${x},${y}`;
      if (seen.has(key)) continue;
      seen.add(key);
      if (Math.sin(t) < 0) far += dot(x, y);
      else near += dot(x, y);
    }
  }
  return { far, near };
}

/**
 * A room's dotted line between two members, in art px: every `gap` pixels, leaving the planets'
 * own disc (and a pixel of air) clear at both ends.
 */
export function linkDots(a: Point, b: Point, s: number, gap = 3, clear = 10): string {
  const x0 = a.x / s;
  const y0 = a.y / s;
  const x1 = b.x / s;
  const y1 = b.y / s;
  const len = Math.hypot(x1 - x0, y1 - y0);
  let d = '';
  for (let t = clear; t <= len - clear; t += gap) {
    d += dot(Math.round(x0 + ((x1 - x0) * t) / len), Math.round(y0 + ((y1 - y0) * t) / len));
  }
  return d;
}

/** Comet position after `step` of COMET_STEPS between two points, on the pixel grid. */
export function cometAt(a: Point, b: Point, step: number, s: number): Point {
  const p = Math.min(COMET_STEPS, Math.max(0, step)) / COMET_STEPS;
  return { x: snap(a.x + (b.x - a.x) * p, s), y: snap(a.y + (b.y - a.y) * p, s) };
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

export interface SkyStars {
  /** The Milky Way's haze: many faint pixels in a band across the sky (majarra, مجرة). */
  haze: string;
  /** Its brighter grains. */
  dust: string;
  /** A few named-looking bright stars, some with a four-point glint. */
  bright: string;
}

/**
 * The night above the orbits, in art px: a diagonal band of dithered stars (the Milky Way, which
 * the app is named after) rising toward inline-end, and a dozen bright stars around it. Nothing
 * lands on the dunes.
 */
export function skyStars(g: SkyGeometry): SkyStars {
  const W = Math.floor(g.width / g.s);
  const H = Math.floor(g.height / g.s);
  const horizon = H - DUNE_ART * ((g.s + 1) / g.s) * 0.9;
  const rand = seeded(W * 131 + H);
  const seen = new Set<string>();
  let haze = '';
  let dust = '';
  let bright = '';
  const put = (x: number, y: number) => {
    const key = `${x},${y}`;
    if (x < 0 || y < 0 || x >= W || y >= horizon || seen.has(key)) return false;
    seen.add(key);
    return true;
  };
  // Band from low at inline-start to high at inline-end.
  const y0 = H * 0.78;
  const y1 = H * 0.08;
  const width = H * 0.2;
  const grains = Math.round((W * width) / 9);
  for (let i = 0; i < grains; i++) {
    const u = rand();
    const v = (rand() + rand() + rand() - 1.5) / 1.5;
    const x = Math.round(u * W);
    const y = Math.round(y0 + (y1 - y0) * u + v * width);
    if (!put(x, y)) continue;
    if (Math.abs(v) < 0.35 && rand() < 0.3) dust += dot(x, y);
    else haze += dot(x, y);
  }
  const stars = Math.max(8, Math.round((W * H) / 2600));
  for (let i = 0; i < stars; i++) {
    const x = Math.round(rand() * (W - 4)) + 2;
    const y = Math.round(rand() * (horizon - 10)) + 2;
    if (!put(x, y)) continue;
    bright += dot(x, y);
    // One in four glints: a short cross, like Suhail's own points.
    if (i % 4 === 0) {
      for (const [dx, dy] of [
        [1, 0],
        [-1, 0],
        [0, 1],
        [0, -1],
      ] as const) {
        if (put(x + dx, y + dy)) dust += dot(x + dx, y + dy);
      }
    }
  }
  return { haze, dust, bright };
}
