import type { CSSProperties } from 'react';
import { comet } from './art';
import { motionStyle, useReducedMotion } from './motion';
import { Pixels, wholeScale } from './Pixels';

export interface CometProps {
  scale?: number;
  /** Flight distance in art px; snapped to a multiple of 12 so each of the 12 steps is whole pixels. */
  travel?: number;
  /** false parks the comet at its start. */
  flying?: boolean;
  reducedMotion?: boolean;
  className?: string;
}

const ART = comet();
const W = 12;
const H = 5;
const STEPS = 12;

/**
 * A hand-off between bots (BRAND.md §6): flies from inline-start toward inline-end in 12 steps
 * over 3 s, so right to left in Arabic and left to right in English (art mirrored by CSS).
 */
export function Comet({ scale = 4, travel = 48, flying = true, reducedMotion, className }: CometProps) {
  const still = useReducedMotion(reducedMotion) || !flying;
  const s = wholeScale(scale);
  const t = Math.max(STEPS, Math.round(travel / STEPS) * STEPS);
  const lane = {
    '--comet-travel': `${t * s}px`,
    inlineSize: `${(W + t) * s}px`,
    blockSize: `${H * s}px`,
  } as CSSProperties;

  return (
    <span className={['sprite', 'sprite-comet', className ?? ''].filter(Boolean).join(' ')} style={lane} aria-hidden="true">
      <span className="sprite-comet__body sprite-anim" data-motion="comet" style={motionStyle(still)}>
        <svg
          className="sprite-comet__art"
          width={W * s}
          height={H * s}
          viewBox={`0 0 ${W} ${H}`}
          shapeRendering="crispEdges"
          focusable="false"
        >
          <Pixels pixels={ART} />
        </svg>
      </span>
    </span>
  );
}
