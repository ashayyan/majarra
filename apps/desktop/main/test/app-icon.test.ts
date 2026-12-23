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
import { SUHAIL_ROWS } from '../src/tray-icon.js';

/** The app icon (2026-12-17): the brand mark on a night tile, pixel-crisp at every size. */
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
  it('scales each art grid only by whole numbers, so every size is crisp', () => {
    for (const size of ICON_SIZES) {
      const { variant, scale } = artFor(size);
      expect(Number.isInteger(scale), `${size} px`).toBe(true);
      const grid = { s: 16, m: 24, l: 32 }[variant];
      expect(grid * scale).toBe(size);
    }
  });

  it('is built from blocks: every pixel equals its art pixel at the largest size', () => {
    const big = appIconRgba(1024);
    const small = appIconRgba(32);
    for (let y = 0; y < 1024; y += 7) {
      for (let x = 0; x < 1024; x += 7) expect(px(big, 1024, x, y)).toEqual(px(small, 32, x >> 5, y >> 5));
    }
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

  it('puts Suhail in the middle: the 32 px art uses the tray star, canopus at its heart', () => {
    const rgba = appIconRgba(32);
    // The large star is the same 15 x 15 art as the tray and the sprite, placed at (8, 8).
    expect(SUHAIL_ROWS[7]?.[7]).toBe('H');
    expect(px(rgba, 32, 15, 15)).toEqual([0xff, 0xf4, 0xd6, 255]);
    expect(px(rgba, 32, 8, 15)).toEqual([0xe8, 0xb0, 0x4b, 255]);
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

describe('the Windows installer', () => {
  it('speaks English only, whatever the language of Windows', () => {
    // Without this list electron-builder ships its own words in every language, Arabic included.
    expect(readYml()).toMatch(/^nsis:\n(?: .*\n)*? {2}installerLanguages: \[en_US\]$/m);
    const question = /MessageBox .*? "([^"]*)"/.exec(readFileSync(path.join(__dirname, '..', 'build', 'installer.nsh'), 'utf8'))?.[1];
    expect(question).toBe('Also delete your Majarra chats, bots, memory and settings from this PC?');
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
