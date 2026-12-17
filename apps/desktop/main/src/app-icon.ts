import { encodePng } from './png.js';

/**
 * The app icon (2026-12-17): the brand mark, Suhail as the sun with a dotted orbit and one sky moon
 * (BRAND.md §7), on a night tile so it reads on light and dark taskbars. Pixel art scales only by
 * whole numbers, so the mark is drawn three times, each crisp at its own grid:
 *   16 art px  -> 16 px
 *   24 art px  -> 24, 48 px
 *   32 art px  -> 32, 64, 128, 256, 512, 1024 px
 * `scripts/make-icons.mjs` writes build/icon.png, icon.ico, icon.icns and build/icons/ from here;
 * the window uses `appIconPng` directly. A test keeps the committed files equal to this code.
 */

type Rgb = readonly [number, number, number];

/** tokens.css values (theme-independent art palette plus the dark theme's night). */
const C = {
  night: [0x0d, 0x0e, 0x14],
  surface: [0x14, 0x16, 0x1f],
  raised: [0x1d, 0x20, 0x2c],
  line: [0x2b, 0x2f, 0x3e],
  sand: [0xc9, 0xc2, 0xb3],
  gold: [0xe8, 0xb0, 0x4b],
  goldHi: [0xf6, 0xd5, 0x8a],
  canopus: [0xff, 0xf4, 0xd6],
  sky: [0x79, 0xb2, 0xe6],
  skyHi: [0xbf, 0xe0, 0xff],
  skyLo: [0x2f, 0x5f, 0x8f],
} as const satisfies Record<string, Rgb>;

const mix = (a: Rgb, b: Rgb, t: number): Rgb => [
  Math.round(a[0] + (b[0] - a[0]) * t),
  Math.round(a[1] + (b[1] - a[1]) * t),
  Math.round(a[2] + (b[2] - a[2]) * t),
];

/** Orbit dots: sand laid over the tile at about 60 %, opaque so small sizes stay crisp. */
const ORBIT = mix(C.surface, C.sand, 0.62);

/** Suhail at three sizes. # gold, o gold-hi, H canopus. The 15 px one is the tray's and the sprite's. */
const STARS: Readonly<Record<'s' | 'm' | 'l', readonly string[]>> = {
  s: ['....#....', '....#....', '...#o#...', '..#oHo#..', '##oHHHo##', '..#oHo#..', '...#o#...', '....#....', '....#....'],
  m: [
    '.....#.....',
    '.....#.....',
    '....###....',
    '....#o#....',
    '..##oHo##..',
    '###oHHHo###',
    '..##oHo##..',
    '....#o#....',
    '....###....',
    '.....#.....',
    '.....#.....',
  ],
  l: [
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
  ],
};

/** The sky moon, lit from the top-left: h sky-hi, b sky, l sky-lo. */
const MOONS: Readonly<Record<'s' | 'm' | 'l', readonly string[]>> = {
  s: ['.h.', 'hbl', '.l.'],
  m: ['.hhb.', 'hhbbb', 'hbbbl', 'bbbll', '.bll.'],
  l: ['.hhbb.', 'hhhbbb', 'hhbbbl', 'hbbbbl', 'bbbbll', '.bbll.'],
};

const INK: Readonly<Record<string, Rgb>> = {
  '#': C.gold,
  o: C.goldHi,
  H: C.canopus,
  h: C.skyHi,
  b: C.sky,
  l: C.skyLo,
};

interface Variant {
  grid: number;
  /** Corner radius of the tile, in art px. */
  corner: number;
  star: 's' | 'm' | 'l';
  /** Where the star's top-left pixel sits; the orbit is centred on the star's middle pixel. */
  starAt: number;
  orbitRadius: number;
  orbitDots: number;
}

const VARIANTS: Readonly<Record<'s' | 'm' | 'l', Variant>> = {
  s: { grid: 16, corner: 3, star: 's', starAt: 3, orbitRadius: 6, orbitDots: 12 },
  m: { grid: 24, corner: 4, star: 'm', starAt: 6, orbitRadius: 8, orbitDots: 16 },
  l: { grid: 32, corner: 6, star: 'l', starAt: 8, orbitRadius: 11, orbitDots: 24 },
};

/** The moon sits on the orbit up and toward the top-right, like a body caught mid-turn. */
const MOON_ANGLE = (-40 * Math.PI) / 180;

/** Every icon size this app ships, and which art draws it at which whole-number scale. */
export const ICON_SIZES = [16, 24, 32, 48, 64, 128, 256, 512, 1024] as const;
export type IconSize = (typeof ICON_SIZES)[number];

export function artFor(size: IconSize): { variant: 's' | 'm' | 'l'; scale: number } {
  if (size === 16) return { variant: 's', scale: 1 };
  if (size === 24 || size === 48) return { variant: 'm', scale: size / 24 };
  return { variant: 'l', scale: size / 32 };
}

/** Inside the tile's rounded square (stepped corners, like the sprite kit's pixel circles). */
function inTile(x: number, y: number, n: number, r: number): boolean {
  const cx = x < r ? r - 0.5 : x >= n - r ? n - r - 0.5 : x;
  const cy = y < r ? r - 0.5 : y >= n - r ? n - r - 0.5 : y;
  return Math.hypot(x - cx, y - cy) <= r;
}

/** One art grid: a colour (or null, clear) per art pixel, rows top to bottom, `grid * grid` long. */
export function drawArt(key: 's' | 'm' | 'l'): { grid: number; pixels: (Rgb | null)[] } {
  const v = VARIANTS[key];
  const n = v.grid;
  const pixels: (Rgb | null)[] = Array.from({ length: n * n }, () => null);
  const inside = (x: number, y: number) => x >= 0 && y >= 0 && x < n && y < n && inTile(x, y, n, v.corner);
  const set = (x: number, y: number, c: Rgb) => {
    if (inside(x, y)) pixels[y * n + x] = c;
  };

  // Tile: night, with a light rim (brighter top-left, light from there) so it reads on dark taskbars too.
  for (let y = 0; y < n; y++) {
    for (let x = 0; x < n; x++) {
      if (!inside(x, y)) continue;
      if (!inside(x - 1, y) || !inside(x, y - 1)) set(x, y, C.line);
      else if (!inside(x + 1, y) || !inside(x, y + 1)) set(x, y, C.raised);
      else set(x, y, mix(C.surface, C.night, Math.min(1, (x + y) / (2 * n))));
    }
  }

  const star = STARS[v.star];
  const mid = v.starAt + (star.length - 1) / 2;

  const moon = MOONS[key];
  const moonHalf = (moon.length - 1) / 2;
  const mx = Math.round(mid + v.orbitRadius * Math.cos(MOON_ANGLE) - moonHalf);
  const my = Math.round(mid + v.orbitRadius * Math.sin(MOON_ANGLE) - moonHalf);

  // Dotted orbit, offset half a step so no dot lands on the star's long rays; none under or beside the moon.
  const step = (2 * Math.PI) / v.orbitDots;
  for (let i = 0; i < v.orbitDots; i++) {
    const a = (i + 0.5) * step;
    const x = Math.round(mid + v.orbitRadius * Math.cos(a));
    const y = Math.round(mid + v.orbitRadius * Math.sin(a));
    if (Math.hypot(x - (mx + moonHalf), y - (my + moonHalf)) < moon.length / 2 + 1.2) continue;
    set(x, y, ORBIT);
  }

  const paint = (rows: readonly string[], ox: number, oy: number) =>
    rows.forEach((row, y) =>
      [...row].forEach((ch, x) => {
        const ink = INK[ch];
        if (ink) set(ox + x, oy + y, ink);
      }),
    );
  paint(star, v.starAt, v.starAt);
  paint(moon, mx, my);
  return { grid: n, pixels };
}

/** The icon at `size` px as RGBA, rows top to bottom. */
export function appIconRgba(size: IconSize): Uint8Array {
  const { variant, scale } = artFor(size);
  const art = drawArt(variant);
  const out = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const c = art.pixels[Math.floor(y / scale) * art.grid + Math.floor(x / scale)];
      if (!c) continue;
      const at = (y * size + x) * 4;
      out[at] = c[0];
      out[at + 1] = c[1];
      out[at + 2] = c[2];
      out[at + 3] = 255;
    }
  }
  return out;
}

export function appIconPng(size: IconSize): Buffer {
  return encodePng(appIconRgba(size), size, size);
}

/** A 32-bit BMP (DIB) icon entry: bottom-up BGRA plus an all-clear AND mask; alpha does the shape. */
function dibEntry(size: number, rgba: Uint8Array): Buffer {
  const header = Buffer.alloc(40);
  header.writeUInt32LE(40, 0);
  header.writeInt32LE(size, 4);
  header.writeInt32LE(size * 2, 8); // colour plus mask
  header.writeUInt16LE(1, 12);
  header.writeUInt16LE(32, 14);
  header.writeUInt32LE(size * size * 4, 20);
  const pixels = Buffer.alloc(size * size * 4);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const from = (y * size + x) * 4;
      const to = ((size - 1 - y) * size + x) * 4;
      pixels[to] = rgba[from + 2] ?? 0;
      pixels[to + 1] = rgba[from + 1] ?? 0;
      pixels[to + 2] = rgba[from] ?? 0;
      pixels[to + 3] = rgba[from + 3] ?? 0;
    }
  }
  const maskRow = Math.ceil(size / 32) * 4;
  return Buffer.concat([header, pixels, Buffer.alloc(maskRow * size)]);
}

/** Windows sizes: taskbar, Start, title bar, Explorer views and the installer. */
export const ICO_SIZES = [16, 24, 32, 48, 64, 128, 256] as const satisfies readonly IconSize[];

/** A .ico with every ICO_SIZES entry: BMP up to 128 px (read by every Windows tool, NSIS included), PNG at 256. */
export function appIconIco(): Buffer {
  const images = ICO_SIZES.map((size) => ({ size, data: size === 256 ? appIconPng(size) : dibEntry(size, appIconRgba(size)) }));
  const head = Buffer.alloc(6);
  head.writeUInt16LE(0, 0);
  head.writeUInt16LE(1, 2);
  head.writeUInt16LE(images.length, 4);
  const dir = Buffer.alloc(16 * images.length);
  let offset = 6 + dir.length;
  images.forEach(({ size, data }, i) => {
    const at = i * 16;
    dir[at] = size === 256 ? 0 : size;
    dir[at + 1] = size === 256 ? 0 : size;
    dir.writeUInt16LE(1, at + 4); // planes
    dir.writeUInt16LE(32, at + 6); // bits per pixel
    dir.writeUInt32LE(data.length, at + 8);
    dir.writeUInt32LE(offset, at + 12);
    offset += data.length;
  });
  return Buffer.concat([head, dir, ...images.map((image) => image.data)]);
}

/** macOS .icns with PNG entries (16 to 1024 px, plain and @2x). */
const ICNS_TYPES: ReadonlyArray<readonly [string, IconSize]> = [
  ['icp4', 16],
  ['icp5', 32],
  ['icp6', 64],
  ['ic07', 128],
  ['ic08', 256],
  ['ic09', 512],
  ['ic10', 1024],
  ['ic11', 32],
  ['ic12', 64],
  ['ic13', 256],
  ['ic14', 512],
];

export function appIconIcns(): Buffer {
  const entries = ICNS_TYPES.map(([type, size]) => {
    const png = appIconPng(size);
    const head = Buffer.alloc(8);
    head.write(type, 0, 'ascii');
    head.writeUInt32BE(png.length + 8, 4);
    return Buffer.concat([head, png]);
  });
  const body = Buffer.concat(entries);
  const head = Buffer.alloc(8);
  head.write('icns', 0, 'ascii');
  head.writeUInt32BE(body.length + 8, 4);
  return Buffer.concat([head, body]);
}

/** Linux icon theme sizes, written as build/icons/<n>x<n>.png. */
export const LINUX_SIZES = [16, 24, 32, 48, 64, 128, 256, 512, 1024] as const satisfies readonly IconSize[];

/** Same as electron-builder.yml's appId: the Start menu shortcut carries it, so the taskbar groups and pins under the icon. */
export const APP_USER_MODEL_ID = 'app.majarra.desktop';

/**
 * Where the window's own icon comes from. Packaged Windows takes it from the exe (every size of the
 * .ico); in a dev run the exe is Electron's, so the window loads build/icon.ico. Linux shows the
 * window icon in its task switcher, so it always gets the 256 px art. macOS uses the app bundle's.
 */
export function windowIconSource(platform: NodeJS.Platform, packaged: boolean): 'ico-file' | 'png' | null {
  if (platform === 'darwin') return null;
  if (platform === 'win32') return packaged ? null : 'ico-file';
  return 'png';
}
