import { readFileSync } from 'node:fs';
import path from 'node:path';
import { inflateSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import {
  APP_USER_MODEL_ID,
  ICO_SIZES,
  ICON_SIZES,
  LINUX_SIZES,
  appIconIcns,
  appIconIco,
  appIconPng,
  appIconRgba,
  artFor,
  windowIconSource,
} from '../src/app-icon.js';
/** The app icon: the Ember jeem mark on a near-black rounded tile, crisp at every size. */
const BUILD = path.join(__dirname, '..', 'build');

function pngSize(png: Buffer): [number, number] {
  expect(png.subarray(1, 4).toString('ascii')).toBe('PNG');
  return [png.readUInt32BE(16), png.readUInt32BE(20)];
}

function pngRgba(png: Buffer): Uint8Array {
  const [w, h] = pngSize(png);
  let at = 8;
  const idat: Buffer[] = [];
  while (at < png.length) {
    const length = png.readUInt32BE(at);
    if (png.subarray(at + 4, at + 8).toString('ascii') === 'IDAT') idat.push(png.subarray(at + 8, at + 8 + length));
    at += 12 + length;
  }
  const raw = inflateSync(Buffer.concat(idat));
  const out = new Uint8Array(w * h * 4);
  for (let y = 0; y < h; y++) out.set(raw.subarray(y * (1 + w * 4) + 1, (y + 1) * (1 + w * 4)), y * w * 4);
  return out;
}

const px = (rgba: Uint8Array, size: number, x: number, y: number) => [...rgba.subarray((y * size + x) * 4, (y * size + x) * 4 + 4)];

describe('app icon art', () => {
  it('keeps the taskbar sizes on their art grids and draws the rest at real resolution', () => {
    for (const size of ICON_SIZES) {
      const { variant, scale } = artFor(size);
      if (size > 32) {
        expect(variant, `${size} px`).toBe('direct');
        continue;
      }
      expect(Number.isInteger(scale), `${size} px`).toBe(true);
      const grid = { s: 16, m: 24, l: 32 }[variant as 's' | 'm' | 'l'];
      expect(grid * scale).toBe(size);
    }
  });

  it('draws real curves past 32 px, not stretched 32 px blocks', () => {
    const big = appIconRgba(1024);
    // A block upscale makes every 32x32 cell flat; the real render varies inside one.
    let varies = false;
    for (let y = 160; y < 880 && !varies; y += 40) {
      for (let x = 160; x < 880; x++) {
        if (Math.floor(x / 32) !== Math.floor((x + 1) / 32)) continue;
        if (px(big, 1024, x, y).join() !== px(big, 1024, x + 1, y).join()) {
          varies = true;
          break;
        }
      }
    }
    expect(varies).toBe(true);
    // Still the same tile: clear corners, an opaque heart.
    expect(px(big, 1024, 0, 0)[3]).toBe(0);
    expect(px(big, 1024, 512, 512)[3]).toBe(255);
  });

  it('is fully opaque inside the tile, clear in the rounded corners, and only fully on or off', () => {
    for (const size of [16, 24, 32] as const) {
      const rgba = appIconRgba(size);
      expect(px(rgba, size, 0, 0)[3]).toBe(0);
      expect(px(rgba, size, size - 1, size - 1)[3]).toBe(0);
      expect(px(rgba, size, size >> 1, size >> 1)[3]).toBe(255);
      for (let i = 3; i < rgba.length; i += 4) expect([0, 255]).toContain(rgba[i]);
    }
  });

  it('draws the jeem: an orange stroke with the gold ember nested in its bowl', () => {
    const rgba = appIconRgba(32);
    let orange = 0;
    let gold = 0;
    let minX = 32;
    let maxX = -1;
    let minY = 32;
    let maxY = -1;
    for (let y = 0; y < 32; y++) {
      for (let x = 0; x < 32; x++) {
        const [r, g, b, a] = px(rgba, 32, x, y);
        if (a !== 255) continue;
        if (r === 0xff && g === 0xc4 && b === 0x6b) {
          gold++;
          minX = Math.min(minX, x);
          maxX = Math.max(maxX, x);
          minY = Math.min(minY, y);
          maxY = Math.max(maxY, y);
        } else if (r === 0xff && g === 0x6a && b === 0x1a) {
          orange++;
        }
      }
    }
    expect(orange).toBeGreaterThan(80);
    expect(gold).toBeGreaterThan(0);
    // The ember sits inside the bowl, off centre — the mark's lower half, near its middle.
    expect(minX).toBeGreaterThan(8);
    expect(maxX).toBeLessThan(24);
    expect(minY).toBeGreaterThan(12);
    expect(maxY).toBeLessThan(24);
  });

  it('centres the mark on the tile', () => {
    const rgba = appIconRgba(256);
    let minX = 256;
    let maxX = -1;
    let minY = 256;
    let maxY = -1;
    for (let y = 0; y < 256; y += 2) {
      for (let x = 0; x < 256; x += 2) {
        const [r = 0, g = 0, , a = 0] = px(rgba, 256, x, y);
        // Mark pixels are the warm ones: the tile never goes near the orange or the gold.
        if (a === 255 && r > 0xe0 && g > 0x50) {
          minX = Math.min(minX, x);
          maxX = Math.max(maxX, x);
          minY = Math.min(minY, y);
          maxY = Math.max(maxY, y);
        }
      }
    }
    expect(minX).toBeGreaterThan(24);
    expect(256 - maxX).toBeGreaterThan(24);
    expect(Math.abs(128 - (minX + maxX) / 2)).toBeLessThan(20);
    expect(Math.abs(128 - (minY + maxY) / 2)).toBeLessThan(20);
  });
});

describe('app icon files', () => {
  it('ships a 1024 px master and the Linux set', () => {
    expect(pngSize(readFileSync(path.join(BUILD, 'icon.png')))).toEqual([1024, 1024]);
    for (const size of LINUX_SIZES) {
      expect(pngSize(readFileSync(path.join(BUILD, 'icons', `${size}x${size}.png`)))).toEqual([size, size]);
    }
  });

  it('ships a Windows .ico with 16, 24, 32, 48, 64, 128 and 256 px', () => {
    const ico = readFileSync(path.join(BUILD, 'icon.ico'));
    expect(ico.readUInt16LE(2)).toBe(1);
    const count = ico.readUInt16LE(4);
    const sizes = Array.from({ length: count }, (_, i) => ico[6 + i * 16] || 256);
    expect(sizes).toEqual([...ICO_SIZES]);
    expect(ICO_SIZES).toEqual([16, 24, 32, 48, 64, 128, 256]);
    // Each entry decodes to the art at that size: BMP below 256 (bottom-up BGRA), PNG at 256.
    for (let i = 0; i < count; i++) {
      const size = sizes[i] ?? 0;
      const length = ico.readUInt32LE(6 + i * 16 + 8);
      const offset = ico.readUInt32LE(6 + i * 16 + 12);
      const data = ico.subarray(offset, offset + length);
      const want = appIconRgba(size as (typeof ICO_SIZES)[number]);
      if (size === 256) {
        expect(pngRgba(data)).toEqual(want);
      } else {
        expect(data.readUInt32LE(0)).toBe(40);
        expect(data.readInt32LE(8)).toBe(size * 2);
        const row = size - 1; // bottom-up: the first stored row is the image's last
        const stored = data.subarray(40, 44);
        const top = px(want, size, 0, row);
        expect([stored[2], stored[1], stored[0], stored[3]]).toEqual(top);
      }
    }
  });

  it('ships a macOS .icns with PNG entries up to 1024 px', () => {
    const icns = readFileSync(path.join(BUILD, 'icon.icns'));
    expect(icns.subarray(0, 4).toString('ascii')).toBe('icns');
    expect(icns.readUInt32BE(4)).toBe(icns.length);
    const types: string[] = [];
    for (let at = 8; at < icns.length; at += icns.readUInt32BE(at + 4)) types.push(icns.subarray(at, at + 4).toString('ascii'));
    expect(types).toEqual(expect.arrayContaining(['icp4', 'icp5', 'ic07', 'ic08', 'ic09', 'ic10']));
  });

  it('match the code: run `node scripts/make-icons.mjs` after changing the art', () => {
    expect(readFileSync(path.join(BUILD, 'icon.png')).equals(appIconPng(1024))).toBe(true);
    expect(readFileSync(path.join(BUILD, 'icon.ico')).equals(appIconIco())).toBe(true);
    expect(readFileSync(path.join(BUILD, 'icon.icns')).equals(appIconIcns())).toBe(true);
    for (const size of LINUX_SIZES) {
      expect(readFileSync(path.join(BUILD, 'icons', `${size}x${size}.png`)).equals(appIconPng(size)), `${size}`).toBe(true);
    }
  });
});

// Windows checkouts may turn line ends into CRLF.
const readYml = () => readFileSync(path.join(__dirname, '..', 'electron-builder.yml'), 'utf8').replace(/\r\n/g, '\n');

describe('electron-builder.yml wires the icon everywhere', () => {
  const yml = readYml();
  it.each([
    ['win', /^win:\n(?: .*\n)*? {2}icon: build\/icon\.ico$/m],
    ['mac', /^mac:\n(?: .*\n)*? {2}icon: build\/icon\.icns$/m],
    ['linux', /^linux:\n(?: .*\n)*? {2}icon: build\/icons$/m],
    ['nsis installer', /^nsis:\n(?: .*\n)*? {2}installerIcon: build\/icon\.ico$/m],
    ['nsis uninstaller', /^nsis:\n(?: .*\n)*? {2}uninstallerIcon: build\/icon\.ico$/m],
    ['nsis header', /^nsis:\n(?: .*\n)*? {2}installerHeaderIcon: build\/icon\.ico$/m],
  ])('%s', (_name, pattern) => {
    expect(yml).toMatch(pattern);
  });
});

describe('window icon and taskbar identity', () => {
  it('lets packaged Windows use the exe icon and gives dev runs and Linux the art', () => {
    expect(windowIconSource('win32', true)).toBeNull();
    expect(windowIconSource('win32', false)).toBe('ico-file');
    expect(windowIconSource('linux', true)).toBe('png');
    expect(windowIconSource('linux', false)).toBe('png');
    expect(windowIconSource('darwin', true)).toBeNull();
  });

  it('uses the same app id as the installer shortcut', () => {
    const yml = readYml();
    expect(yml).toMatch(new RegExp(`^appId: ${APP_USER_MODEL_ID.replace(/\./g, '\\.')}$`, 'm'));
  });
});
