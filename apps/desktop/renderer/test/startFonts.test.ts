import { describe, expect, it, vi } from 'vitest';
import { START_FACES, START_SAMPLE, loadStartFonts } from '../src/startFonts';

/** A FontFaceSet stand-in: `load` answers per face as the test says. */
function fontSet(answer: (font: string) => Promise<unknown>) {
  return { load: vi.fn<(font: string, text?: string) => Promise<unknown>>((font) => answer(font)) };
}

describe('brand fonts before the first paint (visual baseline steadiness)', () => {
  it('asks for every start face with Arabic, Latin and digits, so each subset the first screen draws is in', async () => {
    const set = fontSet(() => Promise.resolve([]));
    expect(await loadStartFonts(set, () => new Promise(() => undefined))).toBe('ready');
    expect(set.load.mock.calls.map(([font]) => font)).toEqual([...START_FACES]);
    for (const [, text] of set.load.mock.calls) expect(text).toBe(START_SAMPLE);
    expect(START_SAMPLE).toMatch(/[\u0600-\u06FF]/);
    expect(START_SAMPLE).toMatch(/[A-Za-z]/);
    expect(START_SAMPLE).toMatch(/[0-9]/);
    for (const family of ['IBM Plex Sans Arabic', 'Readex Pro Variable']) {
      expect(START_FACES.some((f) => f.includes(`"${family}"`))).toBe(true);
    }
    for (const gone of ['Pixelify', 'Jersey']) {
      expect(START_FACES.some((f) => f.includes(gone))).toBe(false);
    }
  });

  it('a face that fails to load does not hold the app: the rest still count as ready', async () => {
    const set = fontSet((font) => (font.includes('Readex') ? Promise.reject(new Error('bad file')) : Promise.resolve([])));
    expect(await loadStartFonts(set, () => new Promise(() => undefined))).toBe('ready');
  });

  it('never waits past the guard: a load that never answers gives way, and says so', async () => {
    let fire: (() => void) | undefined;
    const set = fontSet(() => new Promise(() => undefined));
    const result = loadStartFonts(set, () => new Promise<void>((r) => (fire = r)));
    fire?.();
    expect(await result).toBe('late');
  });

  it('a page with no font set (a test page) starts at once', async () => {
    expect(await loadStartFonts(undefined, () => new Promise(() => undefined))).toBe('ready');
  });
});
