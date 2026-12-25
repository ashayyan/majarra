/**
 * Colour sums for the token tests: WCAG contrast, and how far apart two colours are to a person
 * with full colour vision and to one with red or green colour blindness.
 */
type Rgb = readonly [number, number, number];

const toLinear = (c: number): number => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);

export function linear(hex: string): Rgb {
  const m = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(hex);
  if (!m) throw new Error(`not a six-digit colour: ${hex}`);
  return [m[1], m[2], m[3]].map((p) => toLinear(parseInt(p ?? '', 16) / 255)) as unknown as Rgb;
}

/** WCAG 2.2 contrast ratio of two opaque colours. */
export function contrast(a: string, b: string): number {
  const y = (hex: string) => {
    const [r, g, bl] = linear(hex);
    return 0.2126 * r + 0.7152 * g + 0.0722 * bl;
  };
  const [hi, lo] = [y(a), y(b)].sort((p, q) => q - p) as [number, number];
  return (hi + 0.05) / (lo + 0.05);
}

/** Full red or green colour blindness (Machado, Oliveira and Fernandes 2009, severity 1), on linear RGB. */
const SEEN_BY = {
  everyone: [[1, 0, 0], [0, 1, 0], [0, 0, 1]],
  protan: [[0.152286, 1.052583, -0.204868], [0.114503, 0.786281, 0.099216], [-0.003882, -0.048116, 1.051998]],
  deutan: [[0.367322, 0.860646, -0.227968], [0.280085, 0.672501, 0.047413], [-0.01182, 0.04294, 0.968881]],
} as const;
export type Sight = keyof typeof SEEN_BY;

function oklab([r, g, b]: Rgb): Rgb {
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  return [
    0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
  ];
}

/** Distance in OKLab, times 100: 8 is easy to tell apart side by side, 2 is not. */
export function apart(a: string, b: string, sight: Sight = 'everyone'): number {
  const see = (hex: string): Rgb => {
    const rgb = linear(hex);
    const seen = SEEN_BY[sight].map((row) => Math.max(0, Math.min(1, row[0] * rgb[0] + row[1] * rgb[1] + row[2] * rgb[2])));
    return oklab(seen as unknown as Rgb);
  };
  const [p, q] = [see(a), see(b)];
  return 100 * Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]);
}

/** OKLCH lightness and chroma. */
export function lightnessAndChroma(hex: string): { l: number; c: number } {
  const [l, a, b] = oklab(linear(hex));
  return { l, c: Math.hypot(a, b) };
}
