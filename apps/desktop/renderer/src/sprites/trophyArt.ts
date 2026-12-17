// Trophies and the season pass (2026-12-17): hand-drawn pixel maps in Majarra's style (BRAND.md
// §4: lit from the top-left, colours from the --art-* set, whole-pixel scale). Pure data: every
// pixel names a colour token. Drawn here from scratch, none copied.
import type { Pixel, Token } from './art';

/** Rows of characters to pixels; '.' is empty, every other character names a fill. */
export function fromRows(rows: readonly string[], fills: Readonly<Record<string, Token>>, dx = 0, dy = 0): Pixel[] {
  const out: Pixel[] = [];
  rows.forEach((row, y) =>
    [...row].forEach((ch, x) => {
      const fill = fills[ch];
      if (fill) out.push({ x: x + dx, y: y + dy, fill });
    }),
  );
  return out;
}

export type StarTier = 'bronze' | 'silver' | 'gold' | 'platinum';

/** Every tier's star sits centred in this square frame, so swapping tiers never moves a thing. */
export const STAR_FRAME = 13;

// Bronze: a small four-point star, warm and low.
const BRONZE = ['...#...', '...#...', '..#o#..', '##oHo##', '..#o#..', '...#...', '...#...'];
// Silver: longer arms and two glints on the diagonals.
const SILVER = [
  '....#....',
  '....#....',
  '.#..o..#.',
  '...#o#...',
  '##ooHoo##',
  '...#o#...',
  '.#..o..#.',
  '....#....',
  '....#....',
];
// Gold: a full star with a bright core.
const GOLD = [
  '.....#.....',
  '.....#.....',
  '....#o#....',
  '...#ooo#...',
  '..#ooHoo#..',
  '##ooHHHoo##',
  '..#ooHoo#..',
  '...#ooo#...',
  '....#o#....',
  '.....#.....',
  '.....#.....',
];
// Platinum: the gold shape, cooler, with four sparkles at the corners.
const PLATINUM = [
  's...........s',
  '......#......',
  '......#......',
  '.....#o#.....',
  '....#ooo#....',
  '...#ooHoo#...',
  '.##ooHHHoo##.',
  '...#ooHoo#...',
  '....#ooo#....',
  '.....#o#.....',
  '......#......',
  '......#......',
  's...........s',
];
// Not yet earned: a socket, a hollow diamond where the star will be.
const SOCKET = ['...#...', '..#.#..', '.#...#.', '#..o..#', '.#...#.', '..#.#..', '...#...'];

const TIER_FILLS: Readonly<Record<StarTier, Record<string, Token>>> = {
  bronze: { '#': 'var(--art-gold-lo)', o: 'var(--art-ember)', H: 'var(--art-ember-hi)' },
  silver: { '#': 'var(--art-sky-lo)', o: 'var(--art-sand)', H: 'var(--art-canopus)' },
  gold: { '#': 'var(--art-gold)', o: 'var(--art-gold-hi)', H: 'var(--art-canopus)' },
  platinum: { '#': 'var(--art-sky)', o: 'var(--art-sky-hi)', H: 'var(--art-canopus)', s: 'var(--art-gold-hi)' },
};

const centred = (rows: readonly string[]) => (STAR_FRAME - rows.length) / 2;

export function trophyStar(tier: StarTier): Pixel[] {
  const rows = { bronze: BRONZE, silver: SILVER, gold: GOLD, platinum: PLATINUM }[tier];
  const d = centred(rows);
  return fromRows(rows, TIER_FILLS[tier], d, d);
}

export function starSocket(): Pixel[] {
  const d = centred(SOCKET);
  return fromRows(SOCKET, { '#': 'var(--muted)', o: 'var(--muted)' }, d, d).map((p) => ({ ...p, o: 0.75 }));
}

/** Star-burst rays, drawn once around a star that was just earned: 8 short rays on a 21px frame. */
export const BURST_FRAME = 21;
export function burstRays(): Pixel[] {
  const c = 10;
  const out: Pixel[] = [];
  const dirs: Array<[number, number]> = [
    [1, 0],
    [-1, 0],
    [0, 1],
    [0, -1],
    [1, 1],
    [-1, -1],
    [1, -1],
    [-1, 1],
  ];
  for (const [dx, dy] of dirs) {
    const long = dx === 0 || dy === 0;
    for (let i = long ? 7 : 6; i <= (long ? 9 : 7); i++) out.push({ x: c + dx * i, y: c + dy * i, fill: 'var(--art-gold-hi)', o: i % 2 ? 0.7 : 1 });
  }
  return out;
}

// ---------- Badges: 9x9 marks worn beside a bot's planet ----------

export type BadgeArt = 'badge_comet' | 'badge_palm' | 'badge_lantern' | 'badge_falcon';
export const BADGE_FRAME = 9;

const BADGES: Readonly<Record<BadgeArt, { rows: readonly string[]; fills: Record<string, Token> }>> = {
  // A comet crossing toward the reading direction's start: bright head, three-step tail.
  badge_comet: {
    rows: ['.........', '.......t.', '......u..', '.....u.t.', '...ou....', '..Ho.....', '.HHo.....', '..o......', '.........'],
    fills: { H: 'var(--art-canopus)', o: 'var(--art-gold-hi)', u: 'var(--art-gold)', t: 'var(--art-gold-lo)' },
  },
  // A date palm: three fronds, a dates cluster, a banded trunk.
  badge_palm: {
    rows: ['.gg...gg.', 'g..gGg..g', '...GgG...', '..g.d.g..', '....t....', '....T....', '....t....', '....T....', '..sssss..'],
    fills: {
      g: 'var(--art-oasis)',
      G: 'var(--art-oasis-hi)',
      d: 'var(--art-ember)',
      t: 'var(--art-gold-lo)',
      T: 'var(--art-sand)',
      s: 'var(--art-sand)',
    },
  },
  // A fanous: a ring on top, a pointed cap, a lit glass body and a base.
  badge_lantern: {
    rows: ['....o....', '...o.o...', '...ggg...', '..ggggg..', '..gHyHg..', '..gyHyg..', '..gHyHg..', '...ggg...', '..ggggg..'],
    fills: { o: 'var(--art-sand)', g: 'var(--art-gold-lo)', H: 'var(--art-gold-hi)', y: 'var(--art-canopus)' },
  },
  // A falcon's head in profile, hooded eye and hooked beak, facing the reading direction's start.
  badge_falcon: {
    rows: ['...bbbb..', '..bbbbbb.', '.ybBbbbb.', 'yyBBbbbb.', '.y.bbbbb.', '...wbbb..', '...wwbb..', '....wwb..', '.....w...'],
    fills: { b: 'var(--art-sand)', B: 'var(--art-canopus)', y: 'var(--art-gold)', w: 'var(--art-gold-lo)' },
  },
};

export function badgeArt(id: BadgeArt): Pixel[] {
  const art = BADGES[id];
  return fromRows(art.rows, art.fills);
}

// ---------- Planet skins: overlays on the 16px planet, inside the 24px frame (inset 4) ----------

export type SkinArt = 'skin_dunes' | 'skin_sadu' | 'skin_moons';

const INSET = 4;
const SIZE = 16;
const C = (SIZE - 1) / 2;
const R = SIZE / 2 - 1.5;
const inside = (x: number, y: number) => Math.hypot(x - C, y - C) <= R - 0.6;

/** Dunes: two soft sand bands that ripple across the lower half, as wind leaves them. */
function dunes(): Pixel[] {
  const out: Pixel[] = [];
  for (let x = 0; x < SIZE; x++) {
    const wave = Math.round(Math.sin((x / SIZE) * Math.PI * 2) * 1.2);
    for (const [row, o] of [
      [9, 0.55],
      [12, 0.4],
    ] as const) {
      const y = row + wave;
      if (inside(x, y)) out.push({ x: x + INSET, y: y + INSET, fill: 'var(--art-sand)', o });
    }
  }
  return out;
}

/** Sadu: a woven band round the equator, gold chevrons with an ember heart every fourth pixel. */
function sadu(): Pixel[] {
  const out: Pixel[] = [];
  for (let x = 0; x < SIZE; x++) {
    for (const y of [7, 8]) {
      if (!inside(x, y)) continue;
      const heart = x % 4 === 1 && y === 7;
      const chevron = (x + y) % 4 === 0;
      if (heart) out.push({ x: x + INSET, y: y + INSET, fill: 'var(--art-ember)' });
      else out.push({ x: x + INSET, y: y + INSET, fill: chevron ? 'var(--art-gold-hi)' : 'var(--art-gold-lo)' });
    }
  }
  return out;
}

/** Twin moons: one larger, one small, on opposite sides of the planet (they orbit with motion). */
function moons(): Pixel[] {
  return [
    { x: 1, y: 4, fill: 'var(--art-canopus)' },
    { x: 2, y: 4, fill: 'var(--art-sand)' },
    { x: 1, y: 5, fill: 'var(--art-sand)' },
    { x: 2, y: 5, fill: 'var(--art-sky-lo)' },
    { x: 21, y: 19, fill: 'var(--art-sky-hi)' },
  ];
}

/** The pixels a skin lays over the body, and whether they turn around the planet on their own. */
export function skinArt(id: SkinArt): { pixels: Pixel[]; orbits: boolean } {
  if (id === 'skin_moons') return { pixels: moons(), orbits: true };
  return { pixels: id === 'skin_dunes' ? dunes() : sadu(), orbits: false };
}

// ---------- Galaxy themes: a 12x8 swatch for the season track ----------

export type ThemeArt = 'theme_dawn' | 'theme_oasis' | 'theme_rose';

const THEME_SKY: Readonly<Record<ThemeArt, [Token, Token, Token]>> = {
  theme_dawn: ['var(--art-gold-hi)', 'var(--art-gold)', 'var(--art-ember)'],
  theme_oasis: ['var(--art-sky-lo)', 'var(--art-oasis-lo)', 'var(--art-oasis)'],
  theme_rose: ['var(--art-sky-lo)', 'var(--art-rose-lo)', 'var(--art-rose)'],
};

/** Three hard sky bands over a dune line, with one star: the theme as a small window. */
export function themeSwatch(id: ThemeArt): Pixel[] {
  const [top, mid, low] = THEME_SKY[id];
  const out: Pixel[] = [];
  for (let y = 0; y < 8; y++) {
    for (let x = 0; x < 12; x++) {
      const dune = y >= 6 - (x > 3 && x < 9 ? 1 : 0);
      const fill: Token = dune ? 'var(--art-sand)' : y < 2 ? top : y < 4 ? mid : low;
      out.push({ x, y, fill, ...(dune ? {} : { o: y < 2 ? 0.55 : y < 4 ? 0.75 : 0.9 }) });
    }
  }
  out.push({ x: 8, y: 1, fill: 'var(--art-canopus)' });
  return out;
}
