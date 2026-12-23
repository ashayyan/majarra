import { sphere } from './art';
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
