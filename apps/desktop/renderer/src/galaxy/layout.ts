/**
 * Geometry of the galaxy home: the Sun in the middle, bots in fixed slots,
 * rooms as dotted lines between their members. Everything is in inline coordinates (x grows
 * toward inline-end), so the same numbers draw Arabic mirrored by CSS, and every point lands on
 * the art-pixel grid (BRAND.md §5: one art pixel is `s` CSS px). Pure: tested without a DOM.
 */

/** Planet frame in art px (Planet sprite: 16x16 body in a 24x24 frame). */
export const PLANET_FRAME = 24;
/** Room for a planet's name and state under it, in CSS px. */
const LABEL = 38;
/** Dune band height in art px (Dunes sprite). */
export const DUNE_ART = 16;

export interface SkyGeometry {
  width: number;
  height: number;
  /** CSS px per art px. */
  s: 2 | 3;
  cx: number;
  cy: number;
  ry: number;
  slots: Point[];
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

export function skyGeometry(width: number, height: number, count: number, roomInset = 0): SkyGeometry {
  const w = Math.max(240, width);
  const h = Math.max(240, height);
  const s = skyScale(w, h);
  const half = (PLANET_FRAME / 2) * s;
  const top = roomInset + half + 4;
  const bottom = h - Math.round(DUNE_ART * (s + 1) * 0.55) - half - LABEL;
  const cx = snap(w / 2, s);
  const cy = snap((top + bottom) / 2, s);
  const ryMax = Math.max(0, (bottom - top) / 2);
  const rxMax = Math.max(60, w / 2 - half - (w < 480 ? 6 : 34));
  // Seen from just above the plane: flat when the sky is wide, rounder when it is tall.
  const ry = Math.min(ryMax, rxMax * (h > w ? 1 : 0.9));
  const rx = Math.min(rxMax, ry / 0.34);

  const slots = Array.from({ length: count }, (_, i) => {
    const angle = 2 * Math.PI * (1 / 15 + i / count);
    return {
      x: snap(cx + snap(rx, s) * Math.cos(angle), s),
      y: snap(cy + snap(ry, s) * Math.sin(angle), s),
    };
  });

  return { width: w, height: h, s, cx, cy, ry: snap(ry, s), slots };
}

const dot = (x: number, y: number) => `M${x} ${y}h1v1h-1z`;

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

/** Resting point for a handoff comet when motion is off. */
export function cometMidpoint(a: Point, b: Point, s: number): Point {
  return { x: snap((a.x + b.x) / 2, s), y: snap((a.y + b.y) / 2, s) };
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
