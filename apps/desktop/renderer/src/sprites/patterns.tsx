import { useId } from 'react';
import { saduTile, starTile } from './art';
import { patternId, ScaledPixels, wholeScale } from './Pixels';

const SADU = saduTile();
const STARS = starTile();

export interface SaduBandProps {
  scale?: number;
  /** Band height in whole 8-pixel tiles. */
  rows?: number;
  className?: string;
}

/** Sadu band: the 8x8 tile repeated across the inline size. Headers and empty states only (BRAND.md §5). */
export function SaduBand({ scale = 4, rows = 1, className }: SaduBandProps) {
  const s = wholeScale(scale);
  const tile = 8 * s;
  const id = patternId('sadu', useId());
  return (
    <svg
      className={['sprite', 'sprite-sadu', className ?? ''].filter(Boolean).join(' ')}
      width="100%"
      height={tile * Math.max(1, Math.round(rows))}
      shapeRendering="crispEdges"
      aria-hidden="true"
      focusable="false"
    >
      <defs>
        <pattern id={id} width={tile} height={tile} patternUnits="userSpaceOnUse">
          <ScaledPixels pixels={SADU} scale={s} />
        </pattern>
      </defs>
      <rect width="100%" height="100%" fill={`url(#${id})`} />
    </svg>
  );
}

export interface StarfieldProps {
  scale?: number;
  className?: string;
}

/** Background layer: sparse 1-pixel stars on a 16-pixel tile, under 20% opacity. Fills its positioned parent. */
export function Starfield({ scale = 4, className }: StarfieldProps) {
  const s = wholeScale(scale);
  const tile = 16 * s;
  const id = patternId('stars', useId());
  return (
    <svg
      className={['sprite', 'sprite-starfield', className ?? ''].filter(Boolean).join(' ')}
      width="100%"
      height="100%"
      shapeRendering="crispEdges"
      aria-hidden="true"
      focusable="false"
    >
      <defs>
        <pattern id={id} width={tile} height={tile} patternUnits="userSpaceOnUse">
          <ScaledPixels pixels={STARS} scale={s} />
        </pattern>
      </defs>
      <rect width="100%" height="100%" fill={`url(#${id})`} />
    </svg>
  );
}
