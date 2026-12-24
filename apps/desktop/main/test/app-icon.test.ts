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
  markSvg,
  windowIconSource,
  type IconSize,
} from '../src/app-icon.js';

/** The app icon: the sun and one planet on a night tile, drawn for every size. */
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

type At = readonly [number, number];
const luminance = ([r = 0, g = 0, b = 0]: readonly number[]): number => {
  const [x, y, z] = [r, g, b].map((v) => (v / 255 <= 0.04045 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4));
  return 0.2126 * (x ?? 0) + 0.7152 * (y ?? 0) + 0.0722 * (z ?? 0);
};
const contrast = (a: readonly number[], b: readonly number[]): number => {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return ((hi ?? 0) + 0.05) / ((lo ?? 0) + 0.05);
};

describe('app icon art', () => {
  // The middle of the sun, of the planet, and night between the orbit and the far corner.
  const sun: At = [0.4, 0.6];
  const planet: At = [0.71, 0.29];
  const night: At = [0.86, 0.86];
  const at = (size: IconSize, [x, y]: At) => px(appIconRgba(size), size, Math.floor(x * size), Math.floor(y * size));

  it('is a sun and one planet on a night tile, each clear against it at every size', () => {
    for (const size of ICON_SIZES) {
      expect(contrast(at(size, sun), at(size, night)), `sun at ${size}`).toBeGreaterThan(10);
      expect(contrast(at(size, planet), at(size, night)), `planet at ${size}`).toBeGreaterThan(6);
      const [r = 0, , b = 0] = at(size, planet);
      expect(b, `the planet is blue at ${size}`).toBeGreaterThan(r);
    }
  });

  it('keeps night between the sun and the planet, so they stay two things at 16 px', () => {
    for (const size of ICON_SIZES) {
      const rgba = appIconRgba(size);
      let darkest = Infinity;
      for (let t = 0; t <= 1; t += 1 / size) {
        const x = sun[0] + (planet[0] - sun[0]) * t;
        const y = sun[1] + (planet[1] - sun[1]) * t;
        darkest = Math.min(darkest, luminance(px(rgba, size, Math.floor(x * size), Math.floor(y * size))));
      }
      expect(darkest, `${size} px`).toBeLessThan(0.06);
    }
  });

  it('shows its tile on a dark taskbar by a thin light rim, and on a light one by the tile itself', () => {
    for (const size of ICON_SIZES) {
      const rim = px(appIconRgba(size), size, size >> 1, 0);
      const inside = at(size, night);
      expect(luminance(rim), `rim at ${size}`).toBeGreaterThan(luminance(inside));
      expect(contrast(inside, [0xf3, 0xf3, 0xf3])).toBeGreaterThan(12);
    }
  });

  it('is opaque in the middle, clear in the corners, and smooth between', () => {
    for (const size of ICON_SIZES) {
      const rgba = appIconRgba(size);
      expect(rgba).toHaveLength(size * size * 4);
      expect(px(rgba, size, 0, 0)[3]).toBeLessThan(20);
      expect(px(rgba, size, size - 1, size - 1)[3]).toBeLessThan(20);
      expect(px(rgba, size, size >> 1, size >> 1)[3]).toBe(255);
      const alphas = new Set(Array.from({ length: size * size }, (_, i) => rgba[i * 4 + 3]));
      expect(alphas.size, `${size} px`).toBeGreaterThan(3);
    }
  });

  it('is drawn for each size, not blown up from a smaller one', () => {
    const big = appIconRgba(64);
    const small = appIconRgba(32);
    let same = 0;
    for (let y = 0; y < 64; y++) for (let x = 0; x < 64; x++) same += px(big, 64, x, y).join() === px(small, 32, x >> 1, y >> 1).join() ? 1 : 0;
    expect(same / 4096).toBeLessThan(0.8);
  });
});

describe('app icon files', () => {
  it('ships a 1024 px master and the Linux set', () => {
    expect(pngSize(readFileSync(path.join(BUILD, 'icon.png')))).toEqual([1024, 1024]);
    for (const size of LINUX_SIZES) {
      expect(pngSize(readFileSync(path.join(BUILD, 'icons', `${size}x${size}.png`)))).toEqual([size, size]);
    }
  });

  it('ships a Windows .ico with every size Windows asks for, 125 percent included', () => {
    const ico = readFileSync(path.join(BUILD, 'icon.ico'));
    expect(ico.readUInt16LE(2)).toBe(1);
    const count = ico.readUInt16LE(4);
    const sizes = Array.from({ length: count }, (_, i) => ico[6 + i * 16] || 256);
    expect(sizes).toEqual([...ICO_SIZES]);
    expect(ICO_SIZES).toEqual([16, 20, 24, 32, 40, 48, 64, 128, 256]);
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
    // Windows checkouts may turn line ends into CRLF.
    expect(readFileSync(path.join(BUILD, '..', '..', '..', '..', 'site', 'assets', 'logo.svg'), 'utf8').replace(/\r\n/g, '\n')).toBe(markSvg());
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
