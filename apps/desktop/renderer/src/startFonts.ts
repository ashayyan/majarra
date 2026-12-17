/**
 * The brand fonts the first screen draws, loaded before the first render (as the UI language is),
 * so every text is laid out once, in its final font. Without this, text laid out before its font
 * arrived (a select's closed value most of all) could keep the fallback font's line metrics and sit
 * a pixel off on a slow machine, which made the Windows visual baseline differ now and then.
 *
 * Each face is asked for with Arabic, Latin and digits, because the @font-face rules are split by
 * unicode-range and a subset loads only when text needs it. The fonts are bundled files, so this
 * takes a few milliseconds; the guard only keeps a broken font from ever holding the app.
 */
export const START_FACES = Object.freeze([
  '400 16px "IBM Plex Sans Arabic"',
  '500 16px "IBM Plex Sans Arabic"',
  '600 16px "IBM Plex Sans Arabic"',
  '600 20px "Readex Pro Variable"',
  '400 16px "Pixelify Sans Variable"',
  '400 16px "Jersey 10"',
] as const);

/** Arabic, Latin and digits: one character set that touches every subset the first screen uses. */
export const START_SAMPLE = 'مجرة Majarra 0123';

/** Longest the first render waits for the fonts. */
export const START_FONTS_GUARD_MS = 3_000;

/** The part of the page's FontFaceSet used here. */
export interface StartFontSet {
  load(font: string, text?: string): Promise<unknown>;
}

/**
 * 'ready' once every start face has loaded or failed (a failed face is drawn in its fallback, as
 * before); 'late' when the guard ran out first, and the app starts anyway.
 */
export async function loadStartFonts(
  fonts: StartFontSet | undefined,
  guard: () => Promise<void> = () => new Promise((resolve) => setTimeout(resolve, START_FONTS_GUARD_MS)),
): Promise<'ready' | 'late'> {
  if (!fonts) return 'ready';
  const loads = Promise.allSettled(START_FACES.map((face) => fonts.load(face, START_SAMPLE))).then(() => 'ready' as const);
  return Promise.race([loads, guard().then(() => 'late' as const)]);
}
