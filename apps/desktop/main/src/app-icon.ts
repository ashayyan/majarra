import { encodePng } from './png.js';

/**
 * The app icon, the Ember mark: the jeem's bowl curling around a hot ember — the same silhouette
 * the renderer's icons/JeemMark.tsx draws — on a near-black rounded tile so it reads on light and
 * dark taskbars. The path is rasterised once per art grid, so each size stays crisp:
 *   16 art px  -> 16 px
 *   24 art px  -> 24, 48 px
 *   32 art px  -> 32, 64, 128, 256, 512, 1024 px
 * `scripts/make-icons.mjs` writes build/icon.png, icon.ico, icon.icns and build/icons/ from here;
 * the window uses `appIconPng` directly. A test keeps the committed files equal to this code.
 */

type Rgb = readonly [number, number, number];

/** tokens.css, the Ember palette (theme-independent art colours plus the dark theme's night). */
const C = {
  night: [0x14, 0x0e, 0x0b],
  surface: [0x22, 0x18, 0x13],
  raised: [0x30, 0x22, 0x1b],
  line: [0x49, 0x35, 0x2b],
  primary: [0xff, 0x6a, 0x1a],
  gold: [0xff, 0xc4, 0x6b],
  goldLo: [0xa8, 0x5f, 0x14],
  canopus: [0xfb, 0xf1, 0xe8],
} as const satisfies Record<string, Rgb>;

const mix = (a: Rgb, b: Rgb, t: number): Rgb => [
  Math.round(a[0] + (b[0] - a[0]) * t),
  Math.round(a[1] + (b[1] - a[1]) * t),
  Math.round(a[2] + (b[2] - a[2]) * t),
];

/** The jeem's top edge catches the light; a quarter toward canopus reads as a lit rim. */
const PRIMARY_HI = mix(C.primary, C.canopus, 0.28);
/** The ember sits inside the bowl; a darker ring keeps it apart from the stroke at 16 px. */
const EMBER_RIM = mix(C.primary, C.night, 0.35);

/**
 * The mark, same path the renderer's icons/JeemMark draws: one tapered calligraphic stroke that
 * descends into the jeem's wide bowl, with the hot ember nested off centre like the نقطة.
 */
export const JEEM_BODY =
  'M5 9Q9 2 16 5L28 10L27 14C15 13 7 17 8 22Q9 28 27 23C22 31 6 32 4 23Q2 15 17 11L12 9Q9 8 5 9Z';
export const JEEM_EMBER = { cx: 17.8, cy: 19.4, r: 3.2 } as const;

type Pt = readonly [number, number];

/** The path flattened to one polygon; M/L/Q/C/Z only, every curve straightened to short
   chords. `detail` multiplies the chord count, so a 1024 px render gets real resolution
   instead of the 32 px art's facets. */
function jeemPolygon(detail = 1): Pt[] {
  const tokens = JEEM_BODY.match(/[MLQCZ]|-?\d*\.?\d+/g) ?? [];
  const pts: Pt[] = [];
  let x = 0;
  let y = 0;
  let i = 0;
  let cmd = '';
  const num = () => Number(tokens[i++]);
  while (i < tokens.length) {
    const tk = tokens[i];
    if (tk === 'M' || tk === 'L' || tk === 'Q' || tk === 'C' || tk === 'Z') {
      cmd = tk;
      i++;
      if (cmd === 'Z') continue;
    }
    if (cmd === 'M' || cmd === 'L') {
      x = num();
      y = num();
      pts.push([x, y]);
      if (cmd === 'M') cmd = 'L';
    } else if (cmd === 'Q') {
      const cx = num();
      const cy = num();
      const ex = num();
      const ey = num();
      for (let k = 1; k <= 10 * detail; k++) {
        const u = k / (10 * detail);
        pts.push([
          (1 - u) * (1 - u) * x + 2 * (1 - u) * u * cx + u * u * ex,
          (1 - u) * (1 - u) * y + 2 * (1 - u) * u * cy + u * u * ey,
        ]);
      }
      x = ex;
      y = ey;
    } else if (cmd === 'C') {
      const c1x = num();
      const c1y = num();
      const c2x = num();
      const c2y = num();
      const ex = num();
      const ey = num();
      for (let k = 1; k <= 14 * detail; k++) {
        const u = k / (14 * detail);
        const w = 1 - u;
        pts.push([
          w * w * w * x + 3 * w * w * u * c1x + 3 * w * u * u * c2x + u * u * u * ex,
          w * w * w * y + 3 * w * w * u * c1y + 3 * w * u * u * c2y + u * u * u * ey,
        ]);
      }
      x = ex;
      y = ey;
    } else {
      i++;
    }
  }
  return pts;
}

const JEEM_POLY = jeemPolygon();

interface Variant {
  grid: number;
  /** Corner radius of the tile, in art px. */
  corner: number;
  /** Clear art px kept around the mark on every side. */
  pad: number;
}

const VARIANTS: Readonly<Record<'s' | 'm' | 'l', Variant>> = {
  s: { grid: 16, corner: 3, pad: 2 },
  m: { grid: 24, corner: 4, pad: 3 },
  l: { grid: 32, corner: 6, pad: 4 },
};

/** Every icon size this app ships. The three taskbar sizes keep the stepped pixel art;
   everything larger draws the same mark at its real resolution. */
export const ICON_SIZES = [16, 24, 32, 48, 64, 128, 256, 512, 1024] as const;
export type IconSize = (typeof ICON_SIZES)[number];

export function artFor(size: IconSize): { variant: 's' | 'm' | 'l' | 'direct'; scale: number } {
  if (size === 16) return { variant: 's', scale: 1 };
  if (size === 24) return { variant: 'm', scale: 1 };
  if (size === 32) return { variant: 'l', scale: 1 };
  return { variant: 'direct', scale: 1 };
}

/** Inside the tile's rounded square (stepped corners, like the sprite kit's pixel circles). */
function inTile(x: number, y: number, n: number, r: number): boolean {
  const cx = x < r ? r - 0.5 : x >= n - r ? n - r - 0.5 : x;
  const cy = y < r ? r - 0.5 : y >= n - r ? n - r - 0.5 : y;
  return Math.hypot(x - cx, y - cy) <= r;
}

/**
 * The jeem alone on a `grid x grid` field, a colour (or null, clear) per art pixel. The path's
 * 0..32 space is scaled to fit inside `pad` art px of margin; the ember's dot and rim land after
 * the stroke. Shared by the tiled app icon and the transparent tray PNG.
 */
export function jeemArt(grid: number, pad: number, poly: readonly Pt[] = JEEM_POLY): (Rgb | null)[] {
  const pixels: (Rgb | null)[] = Array.from({ length: grid * grid }, () => null);
  const scale = (grid - pad * 2) / 32;
  const px = (gx: number, gy: number): Pt => [(gx + 0.5 - pad) / scale, (gy + 0.5 - pad) / scale];
  const inside: boolean[] = new Array(grid * grid).fill(false);
  // Scanline fill: each row's crossings sorted, pairs filled — the same even-odd rule as
  // inJeem, at a fraction of its per-pixel cost on the 1024 px master.
  for (let y = 0; y < grid; y++) {
    const [, ay] = px(0, y);
    const xs: number[] = [];
    const n = poly.length;
    for (let i = 0, j = n - 1; i < n; j = i++) {
      const pi = poly[i];
      const pj = poly[j];
      if (!pi || !pj) continue;
      const [xi, yi] = pi;
      const [xj, yj] = pj;
      if (yi > ay !== yj > ay) xs.push(((xj - xi) * (ay - yi)) / (yj - yi) + xi);
    }
    xs.sort((a, b) => a - b);
    for (let x = 0; x < grid; x++) {
      const [ax] = px(x, y);
      let count = 0;
      for (const cx of xs) {
        if (ax < cx) break;
        count++;
      }
      inside[y * grid + x] = count % 2 === 1;
    }
  }
  for (let y = 0; y < grid; y++) {
    for (let x = 0; x < grid; x++) {
      if (!inside[y * grid + x]) continue;
      // Rim light: the first filled row of the stroke catches it.
      const litTop = y === 0 || !inside[(y - 1) * grid + x];
      pixels[y * grid + x] = litTop ? PRIMARY_HI : C.primary;
    }
  }
  // The ember: a gold dot nested in the bowl's hollow — off the stroke, not on it — ringed in a
  // darker orange where it meets the jeem so the two stay apart at 16 px.
  const [ex, ey] = [JEEM_EMBER.cx, JEEM_EMBER.cy];
  const r = JEEM_EMBER.r;
  const rim = r + Math.max(0.7, 1.4 / scale);
  for (let y = 0; y < grid; y++) {
    for (let x = 0; x < grid; x++) {
      const [ax, ay] = px(x, y);
      const d = Math.hypot(ax - ex, ay - ey);
      if (d <= r) pixels[y * grid + x] = C.gold;
      else if (d <= rim && inside[y * grid + x]) pixels[y * grid + x] = EMBER_RIM;
    }
  }
  return pixels;
}

/** One art grid: a colour (or null, clear) per art pixel, rows top to bottom, `grid * grid` long. */
export function drawArt(key: 's' | 'm' | 'l'): { grid: number; pixels: (Rgb | null)[] } {
  const v = VARIANTS[key];
  return { grid: v.grid, pixels: tileArt(v.grid, v.pad, v.corner) };
}

/** The mark on its tile at any grid: the small sizes' stepped art and the large sizes' real render. */
function tileArt(n: number, pad: number, corner: number, poly: readonly Pt[] = JEEM_POLY): (Rgb | null)[] {
  const pixels = jeemArt(n, pad, poly);
  const inside = (x: number, y: number) => x >= 0 && y >= 0 && x < n && inTile(x, y, n, corner);

  // Tile under the mark: night warming toward the surface, with a light rim (brighter top-left)
  // so it reads on dark taskbars too. Clear pixels only — the mark stays on top.
  for (let y = 0; y < n; y++) {
    for (let x = 0; x < n; x++) {
      if (!inside(x, y) || pixels[y * n + x]) continue;
      if (!inside(x - 1, y) || !inside(x, y - 1)) pixels[y * n + x] = C.line;
      else if (!inside(x + 1, y) || !inside(x, y + 1)) pixels[y * n + x] = C.raised;
      else pixels[y * n + x] = mix(C.surface, C.night, Math.min(1, (x + y) / (2 * n)));
    }
  }
  return pixels;
}

/** The icon at `size` px as RGBA, rows top to bottom. */
export function appIconRgba(size: IconSize): Uint8Array {
  const { variant, scale } = artFor(size);
  // 48 px and up: draw the mark at the real size — the same jeemArt at an eighth-size pad and
  // a proportionate corner, with a finer polygon so the curves stay curves.
  const pixels =
    variant === 'direct'
      ? tileArt(
          size,
          Math.max(1, Math.round(size / 8)),
          Math.max(2, Math.round((size / 32) * 6)),
          jeemPolygon(Math.max(1, Math.min(8, Math.round(size / 64)))),
        )
      : drawArt(variant).pixels;
  const grid = variant === 'direct' ? size : { s: 16, m: 24, l: 32 }[variant];
  const out = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const c = pixels[Math.floor(y / scale) * grid + Math.floor(x / scale)];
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
