import { LOOK, rgb, type Rgb } from './look.js';

/**
 * The mark (docs/BRAND.md): the person's sun, low on one side, and one bot's planet on its orbit, on a
 * night tile so it reads on light and dark taskbars alike. Shapes are measured, not sampled, so an edge
 * is smooth at any size; the small sizes have their own places on whole and half pixels, so they
 * stay clear. The tray wears the same mark, and three more that differ in shape and not only in colour.
 */
export type Mark =
  /** Nothing runs. The app's own icon. */
  | 'rest'
  /** Something runs: the planet goes round the sun, which moves to the middle, and leaves a broad bright trail. */
  | 'working'
  /** Routines are paused: two bars. */
  | 'paused'
  /** A question waits for the person: the eclipse a planet shows in the app. */
  | 'needs-you';

interface Places {
  /** x, y, radius, in pixels. */
  readonly sun: readonly [number, number, number];
  readonly planet: readonly [number, number, number];
  /** Night kept clear around the planet. */
  readonly gap: number;
  readonly orbit: number;
  readonly corner: number;
}

/** Sizes people see at their real size get their own drawing. */
const SMALL: Readonly<Record<number, Places>> = {
  16: { sun: [6.5, 9.5, 3.5], planet: [11.5, 4.5, 2.5], gap: 1, orbit: 1, corner: 3.5 },
  20: { sun: [8, 12, 4.5], planet: [14.7, 5.3, 3], gap: 1.25, orbit: 1, corner: 4.5 },
  24: { sun: [9.5, 14.5, 5.5], planet: [17.3, 6.7, 3.5], gap: 1.5, orbit: 1.25, corner: 5.5 },
  32: { sun: [12.5, 19.5, 7], planet: [22.4, 9.6, 4.5], gap: 2, orbit: 1.5, corner: 7 },
};

function placesFor(size: number): Places {
  return (
    SMALL[size] ?? {
      sun: [size * 0.39, size * 0.61, size * 0.22],
      planet: [size * 0.7, size * 0.3, size * 0.135],
      gap: size * 0.055,
      orbit: size * 0.028,
      corner: size * 0.225,
    }
  );
}

const TURN = 2 * Math.PI;
/** At work the planet stands up and to the right, and its trail reaches this much of the way round behind it. */
const PLANET_AT = 0.125;
const TRAIL = 0.74;

/** The same sun and planet at work: the sun in the middle, so the whole way round fits on the tile. */
function placesAtWork(size: number) {
  const mid = size / 2;
  const orbit = size * 0.34;
  const on = (turn: number): readonly [number, number] => [mid + orbit * Math.cos(turn * TURN), mid + orbit * Math.sin(turn * TURN)];
  return { sun: size * 0.17, orbit, trail: size * 0.125, planet: on(-PLANET_AT), planetR: size * 0.15, tail: on(-PLANET_AT - TRAIL) };
}

const TILE = rgb(LOOK.bg);
const RIM: Rgb = [255, 255, 255];
const ORBIT = rgb(LOOK.control);
const SUN = rgb(LOOK.sun);
/** The sun is brightest in its middle, as in the app (planets.css). */
const SUN_HEART: Rgb = [255, 246, 219];
const PLANET = rgb(LOOK.planet);
const PLANET_LIT: Rgb = [226, 241, 255];
const PLANET_NIGHT: Rgb = [45, 82, 130];
const BARS = rgb(LOOK.ink2);

/** Where the drawn orbit ends, as parts of its radius: this far toward the planet, that far to each side. */
const ORBIT_END = 0.1;
const ORBIT_SIDE = Math.sqrt(1 - ORBIT_END * ORBIT_END);

const clamp = (v: number): number => (v < 0 ? 0 : v > 1 ? 1 : v);
const ease = (v: number): number => {
  const t = clamp(v);
  return t * t * (3 - 2 * t);
};
const mix = (a: Rgb, b: Rgb, t: number): Rgb => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
/** Distance without Math.hypot, whose last bit may differ between engines; the files are compared byte for byte. */
const far = (dx: number, dy: number): number => Math.sqrt(dx * dx + dy * dy);
/** How much of a pixel a shape covers, from the signed distance of its middle to the shape's edge. */
const cover = (distance: number): number => clamp(0.5 - distance);

/** Signed distance to a box with round corners, centred on (cx, cy). */
function boxDistance(x: number, y: number, cx: number, cy: number, halfW: number, halfH: number, r: number): number {
  const qx = Math.abs(x - cx) - halfW + r;
  const qy = Math.abs(y - cy) - halfH + r;
  return far(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0) - r;
}

/** A mark at `size` px as RGBA, rows top to bottom. */
export function drawMark(size: number, mark: Mark = 'rest'): Uint8Array {
  const { sun, planet, gap, orbit, corner } = placesFor(size);
  const [sx, sy, sr] = sun;
  const [px, py, pr] = planet;
  const mid = size / 2;
  const orbitR = far(px - sx, py - sy);
  // From the sun toward the planet; the planet is lit from the other way.
  const ux = (px - sx) / orbitR;
  const uy = (py - sy) / orbitR;
  const round = size >= 32;
  const glow = size >= 40;
  // A line one pixel wide needs a lighter grey to be seen.
  const orbitInk = round ? ORBIT : mix(ORBIT, BARS, 0.5);
  const going = placesAtWork(size);
  const out = new Uint8Array(size * size * 4);

  for (let j = 0; j < size; j++) {
    for (let i = 0; i < size; i++) {
      const x = i + 0.5;
      const y = j + 0.5;
      const edge = boxDistance(x, y, mid, mid, mid, mid, corner);
      const alpha = cover(edge);
      if (alpha === 0) continue;
      let c = TILE;
      const rim = Math.max(1, size / 128);
      c = mix(c, RIM, 0.14 * cover(-(edge + rim)));

      if (mark === 'working') {
        const fromSun = far(x - mid, y - mid);
        // How far behind the planet this is, as a part of the way round.
        const behind = 1 - ((Math.atan2(y - mid, x - mid) / TURN + 1 + PLANET_AT) % 1);
        const fromTrail = behind < TRAIL ? Math.abs(fromSun - going.orbit) : far(x - going.tail[0], y - going.tail[1]);
        c = mix(c, PLANET, cover(fromTrail - going.trail / 2));
        c = mix(c, mix(SUN_HEART, SUN, clamp((fromSun / going.sun - 0.35) / 0.6)), cover(fromSun - going.sun));
        const fromPlanet = far(x - going.planet[0], y - going.planet[1]);
        c = mix(c, PLANET_LIT, cover(fromPlanet - going.planetR));
      } else if (mark === 'rest') {
        const fromSun = far(x - sx, y - sy);
        if (glow && fromSun > sr) {
          const t = clamp(1 - (fromSun - sr) / (sr * 0.9));
          c = mix(c, SUN, 0.26 * t * t);
        }
        // The near half of the orbit only, with round ends, so nothing runs into the tile's edge.
        const along = (x - sx) * ux + (y - sy) * uy;
        const across = (x - sx) * uy - (y - sy) * ux;
        const fromOrbit = along > ORBIT_END * orbitR ? Math.abs(fromSun - orbitR) : far(along - ORBIT_END * orbitR, Math.abs(across) - ORBIT_SIDE * orbitR);
        c = mix(c, orbitInk, cover(fromOrbit - orbit / 2));
        c = mix(c, mix(SUN_HEART, SUN, clamp((fromSun / sr - 0.35) / 0.6)), cover(fromSun - sr));
        const fromPlanet = far(x - px, y - py);
        c = mix(c, TILE, cover(fromPlanet - pr - gap));
        let body = PLANET;
        if (round) {
          // -1 on the side away from the sun, 1 on the side that faces it.
          const lit = clamp((-((x - px) * ux + (y - py) * uy) / pr + 1) / 2);
          body = mix(mix(PLANET_NIGHT, PLANET, ease((lit - 0.02) / 0.5)), PLANET_LIT, 0.8 * ease((lit - 0.3) / 0.7));
        }
        c = mix(c, body, cover(fromPlanet - pr));
      } else if (mark === 'paused') {
        // Whole pixels, so both bars have hard sides at every tray size.
        const wide = Math.round(size * 0.17);
        const between = Math.max(1, Math.round(size * 0.06));
        const tall = Math.round(size * 0.25);
        const away = between + wide / 2;
        c = mix(c, BARS, cover(boxDistance(Math.abs(x - mid), y, away, mid, wide / 2, tall, wide * 0.2)));
      } else {
        const d = far(x - mid, y - mid);
        const outer = Math.round(size * 0.75) / 2;
        const inner = outer - Math.max(2, size * 0.13);
        c = mix(c, SUN, cover(Math.max(d - outer, inner - d)));
      }

      const at = (j * size + i) * 4;
      out[at] = Math.round(c[0]);
      out[at + 1] = Math.round(c[1]);
      out[at + 2] = Math.round(c[2]);
      out[at + 3] = Math.round(alpha * 255);
    }
  }
  return out;
}

const hex = (c: Rgb): string => `#${c.map((v) => v.toString(16).padStart(2, '0')).join('')}`;
const at = (v: number): string => String(Math.round(v * 100) / 100);

/** The mark at rest as an SVG, from the same places as the large icons: the landing page's logo and tab icon. */
export function markSvg(): string {
  const size = 100;
  const { sun, planet, gap, orbit, corner } = placesFor(size);
  const [sx, sy, sr] = sun;
  const [px, py, pr] = planet;
  const r = far(px - sx, py - sy);
  const ux = (px - sx) / r;
  const uy = (py - sy) / r;
  const end = (side: 1 | -1): string => `${at(sx + r * (ORBIT_END * ux + side * ORBIT_SIDE * uy))} ${at(sy + r * (ORBIT_END * uy - side * ORBIT_SIDE * ux))}`;
  return [
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${size} ${size}" width="160" height="160">`,
    '<defs>',
    `<radialGradient id="light" gradientUnits="userSpaceOnUse" cx="${at(sx)}" cy="${at(sy)}" r="${at(sr * 1.9)}"><stop offset=".53" stop-color="${LOOK.sun}" stop-opacity=".26"/><stop offset=".765" stop-color="${LOOK.sun}" stop-opacity=".065"/><stop offset="1" stop-color="${LOOK.sun}" stop-opacity="0"/></radialGradient>`,
    `<radialGradient id="sun"><stop offset=".35" stop-color="${hex(SUN_HEART)}"/><stop offset=".95" stop-color="${LOOK.sun}"/></radialGradient>`,
    `<linearGradient id="planet" gradientUnits="userSpaceOnUse" x1="${at(px - ux * pr)}" y1="${at(py - uy * pr)}" x2="${at(px + ux * pr)}" y2="${at(py + uy * pr)}"><stop stop-color="${hex(PLANET_LIT)}"/><stop offset=".55" stop-color="${LOOK.planet}"/><stop offset="1" stop-color="${hex(PLANET_NIGHT)}"/></linearGradient>`,
    '</defs>',
    `<rect width="${size}" height="${size}" rx="${at(corner)}" fill="${LOOK.bg}"/>`,
    `<rect x=".5" y=".5" width="${size - 1}" height="${size - 1}" rx="${at(corner - 0.5)}" fill="none" stroke="${hex(RIM)}" stroke-opacity=".14"/>`,
    `<circle cx="${at(sx)}" cy="${at(sy)}" r="${at(sr * 1.9)}" fill="url(#light)"/>`,
    `<path d="M${end(1)}A${at(r)} ${at(r)} 0 0 1 ${end(-1)}" fill="none" stroke="${LOOK.control}" stroke-width="${at(orbit)}" stroke-linecap="round"/>`,
    `<circle cx="${at(sx)}" cy="${at(sy)}" r="${at(sr)}" fill="url(#sun)"/>`,
    `<circle cx="${at(px)}" cy="${at(py)}" r="${at(pr + gap)}" fill="${LOOK.bg}"/>`,
    `<circle cx="${at(px)}" cy="${at(py)}" r="${at(pr)}" fill="url(#planet)"/>`,
    '</svg>',
    '',
  ].join('\n');
}
