// Pixel maps for the sprite kit, ported from docs/brand/brand-board.html (BRAND.md §5).
// Pure data: every pixel names a colour token, never a literal colour.

export type Token = `var(--${string})`;

export interface Pixel {
  x: number;
  y: number;
  fill: Token;
  /** Fill opacity; omitted means fully opaque. */
  o?: number;
}

export const PLANET_COLORS = ['sky', 'oasis', 'rose', 'gold', 'ember'] as const;
export type PlanetColor = (typeof PLANET_COLORS)[number];

/** Rings, as on the brand board: rose wears a gold ring, ember a sand one. */
const PLANET_RING: Partial<Record<PlanetColor, Token>> = {
  rose: 'var(--art-gold-hi)',
  ember: 'var(--art-sand)',
};

/** Later pixels paint over earlier ones on the same spot, like stacked rects did on the board. */
export function flatten(pixels: Pixel[]): Pixel[] {
  const map = new Map<string, Pixel>();
  for (const p of pixels) {
    map.delete(`${p.x},${p.y}`);
    map.set(`${p.x},${p.y}`, p.o === undefined || p.o >= 1 ? { x: p.x, y: p.y, fill: p.fill } : p);
  }
  return [...map.values()];
}

export const shift = (pixels: Pixel[], dx: number, dy: number): Pixel[] =>
  pixels.map((p) => ({ ...p, x: p.x + dx, y: p.y + dy }));

/**
 * A lit sphere: light from the top-left, two-step dither between base and hi / base and lo,
 * and a darker rim on the shadow side. Same maths as the board's planet().
 */
export function sphere(base: Token, hi: Token, lo: Token, size = 16): Pixel[] {
  const out: Pixel[] = [];
  const c = (size - 1) / 2;
  const R = size / 2 - 1.5;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const dx = x - c;
      const dy = y - c;
      const d = Math.hypot(dx, dy);
      if (d > R) continue;
      const light = (-dx - dy) / (R * 1.4);
      let fill = base;
      if (light > 0.45) fill = hi;
      else if (light > 0.25) fill = (x + y) % 2 ? hi : base;
      else if (light < -0.55) fill = lo;
      else if (light < -0.3) fill = (x + y) % 2 ? lo : base;
      if (d > R - 0.9 && light < 0) fill = lo;
      out.push({ x, y, fill });
    }
  }
  return out;
}

/** The thin tilted ring drawn either side of a 16px planet. */
export function planetRing(fill: Token, size = 16): Pixel[] {
  const out: Pixel[] = [];
  const c = (size - 1) / 2;
  const R = size / 2 - 1.5;
  for (let x = 0; x < size; x++) {
    if (Math.abs(x - c) > R - 3) out.push({ x, y: Math.round(c + (x - c) * 0.35), fill });
  }
  return out;
}

export function planetArt(color: PlanetColor): { body: Pixel[]; ring: Pixel[] | null } {
  const body = sphere(`var(--art-${color})`, `var(--art-${color}-hi)`, `var(--art-${color}-lo)`);
  const ringFill = PLANET_RING[color];
  return { body, ring: ringFill ? planetRing(ringFill) : null };
}

/** Dots on a circle every `stepDeg` degrees, snapped to pixels, no duplicates. */
export function pixelCircle(cx: number, cy: number, r: number, fill: Token, stepDeg: number): Pixel[] {
  const out: Pixel[] = [];
  for (let a = 0; a < 360; a += stepDeg) {
    const rad = (a * Math.PI) / 180;
    out.push({ x: Math.round(cx + r * Math.cos(rad)), y: Math.round(cy + r * Math.sin(rad)), fill });
  }
  return flatten(out);
}

/** A solid 1-pixel ring: every pixel whose centre lies within half a pixel of radius r. Symmetric, no notches. */
export function pixelRing(c: number, r: number, fill: Token): Pixel[] {
  const out: Pixel[] = [];
  const size = Math.ceil(2 * c + 1);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      if (Math.abs(Math.hypot(x - c, y - c) - r) < 0.5) out.push({ x, y, fill });
    }
  }
  return out;
}

/** Suhail: 15x15 four-point star, gold glow, gold-hi core, canopus highlight (BRAND.md §2). */
const STAR = [
  '.......#.......',
  '.......#.......',
  '......###......',
  '......#o#......',
  '.....##o##.....',
  '....##ooo##....',
  '..###ooHoo###..',
  '####ooHHHoo####',
  '..###ooHoo###..',
  '....##ooo##....',
  '.....##o##.....',
  '......#o#......',
  '......###......',
  '.......#.......',
  '.......#.......',
];

export function star(): Pixel[] {
  const fills: Record<string, Token> = {
    '#': 'var(--art-gold)',
    o: 'var(--art-gold-hi)',
    H: 'var(--art-canopus)',
  };
  const out: Pixel[] = [];
  STAR.forEach((row, y) =>
    [...row].forEach((ch, x) => {
      const fill = fills[ch];
      if (fill) out.push({ x, y, fill });
    }),
  );
  return out;
}

/**
 * Comet, 12x5. Head at the low-x end, tail fading in four steps toward high x, so the art
 * reads as flying toward -x; CSS mirrors it where it flies to the right. Board's comet().
 */
export function comet(): Pixel[] {
  const tail: Array<[number, number, number]> = [
    [0, 2, 0.25], [1, 2, 0.25], [2, 2, 0.4], [3, 1, 0.4], [3, 2, 0.55], [3, 3, 0.4], [4, 2, 0.7],
    [5, 1, 0.7], [5, 2, 0.85], [5, 3, 0.7], [6, 2, 1], [7, 1, 1], [7, 2, 1], [7, 3, 1],
  ];
  const out: Pixel[] = tail.map(([x, y, o]) =>
    o === 1 ? { x: 11 - x, y, fill: 'var(--comet-head)' } : { x: 11 - x, y, fill: 'var(--gold)', o },
  );
  out.push(
    { x: 4, y: 1, fill: 'var(--art-gold-hi)' },
    { x: 4, y: 3, fill: 'var(--art-gold-hi)' },
    { x: 3, y: 2, fill: 'var(--comet-head)' },
  );
  return flatten(out);
}

/** Sadu tile, 8x8: diamond/chevron in gold with an ember heart. */
const SADU = ['g......g', '.g....g.', '..g..g..', '...ee...', '...ee...', '..g..g..', '.g....g.', 'g......g'];

export function saduTile(): Pixel[] {
  const out: Pixel[] = [];
  SADU.forEach((row, y) =>
    [...row].forEach((ch, x) => {
      if (ch === 'g') out.push({ x, y, fill: 'var(--gold)', o: 0.55 });
      if (ch === 'e') out.push({ x, y, fill: 'var(--ember)', o: 0.7 });
    }),
  );
  return out;
}

/** Starfield tile, 16x16: two sparse stars, both under 20% opacity. */
export function starTile(): Pixel[] {
  return [
    { x: 7, y: 3, fill: 'var(--gold)', o: 0.18 },
    { x: 2, y: 11, fill: 'var(--canopus)', o: 0.12 },
  ];
}

/** Dots for an orbit of radius r, spaced about 2.8 px apart like the board's 8-degree ring at r=20. */
export function orbitRing(c: number, r: number): Pixel[] {
  const dots = Math.max(8, Math.round((2 * Math.PI * r) / 2.8));
  return pixelCircle(c, c, r, 'var(--line)', 360 / dots);
}
