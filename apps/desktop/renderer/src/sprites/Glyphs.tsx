import { sphere, type Pixel } from './art';
import { Pixels, wholeScale } from './Pixels';

const MOON = sphere('var(--art-sky)', 'var(--art-sky-hi)', 'var(--art-sky-lo)', 8);

/** 8x8 sky moon from the logo mark (BRAND.md §5). Decorative. */
export function Moon({ scale = 2 }: { scale?: number }) {
  const s = wholeScale(scale);
  return (
    <svg
      className="sprite sprite-moon"
      width={8 * s}
      height={8 * s}
      viewBox="0 0 8 8"
      shapeRendering="crispEdges"
      aria-hidden="true"
      focusable="false"
    >
      <Pixels pixels={MOON} />
    </svg>
  );
}

function fromRows(rows: readonly string[]): Pixel[] {
  return rows.flatMap((row, y) =>
    [...row].flatMap((ch, x) => (ch === '#' ? [{ x, y, fill: 'var(--canopus)' as const }] : [])),
  );
}

// 9x9 pixel sun for the theme toggle: a round core and four short rays plus diagonals.
const SUN = fromRows([
  '....#....',
  '.#.....#.',
  '...###...',
  '..#####..',
  '#.#####.#',
  '..#####..',
  '...###...',
  '.#.....#.',
  '....#....',
]);

/** Pixel sun icon in the text colour. Decorative: the button carries the name. */
export function SunGlyph({ scale = 2 }: { scale?: number }) {
  const s = wholeScale(scale);
  return (
    <svg
      className="sprite sprite-glyph"
      width={9 * s}
      height={9 * s}
      viewBox="0 0 9 9"
      shapeRendering="crispEdges"
      aria-hidden="true"
      focusable="false"
    >
      <Pixels pixels={SUN} />
    </svg>
  );
}
