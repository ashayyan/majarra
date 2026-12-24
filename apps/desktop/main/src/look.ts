/**
 * The few colours main draws with itself: the windows before the page is there, the page that says it
 * could not load, and the icons. They are the renderer's tokens (styles/tokens.css and
 * planets/looks.ts); test/look.test.ts fails when the two differ or when main grows another colour.
 */
export const LOOK = Object.freeze({
  side: '#101214',
  bg: '#17191c',
  raise: '#1f2226',
  control: '#737b84',
  ink: '#eceef0',
  ink2: '#b0b6bd',
  sun: '#ffcf5c',
  /** The ice blue planet: its hue, then the darker and the lighter colour of its surface. */
  planet: '#8fc4ff',
} as const);

export type Rgb = readonly [number, number, number];

export function rgb(hex: string): Rgb {
  const n = Number.parseInt(hex.slice(1), 16);
  return [n >> 16, (n >> 8) & 255, n & 255];
}
