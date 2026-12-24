import { drawMark } from './icon-art.js';
import { encodePng } from './png.js';

export { markSvg } from './icon-art.js';

/**
 * The app icon: the mark of icon-art.ts at every size the systems ask for, each size drawn on its own.
 * `scripts/make-icons.mjs` writes build/icon.png, icon.ico, icon.icns and build/icons/ from here, and
 * the landing page's logo; the window uses `appIconPng` directly. A test keeps the committed files
 * equal to this code.
 */

/** Every icon size this app ships. */
export const ICON_SIZES = [16, 20, 24, 32, 40, 48, 64, 128, 256, 512, 1024] as const;
export type IconSize = (typeof ICON_SIZES)[number];

/** The icon at `size` px as RGBA, rows top to bottom. */
export function appIconRgba(size: IconSize): Uint8Array {
  return drawMark(size, 'rest');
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

/** Windows sizes: taskbar, Start, title bar, Explorer views and the installer; 20 and 40 are small and large icons at 125 percent. */
export const ICO_SIZES = [16, 20, 24, 32, 40, 48, 64, 128, 256] as const satisfies readonly IconSize[];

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
 * window icon in its task switcher, so it always gets the 256 px icon. macOS uses the app bundle's.
 */
export function windowIconSource(platform: NodeJS.Platform, packaged: boolean): 'ico-file' | 'png' | null {
  if (platform === 'darwin') return null;
  if (platform === 'win32') return packaged ? null : 'ico-file';
  return 'png';
}
