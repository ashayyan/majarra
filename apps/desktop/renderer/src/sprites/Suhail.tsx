import { pixelCircle, shift, star } from './art';
import { motionStyle, useReducedMotion } from './motion';
import { Pixels, wholeScale } from './Pixels';

export type SuhailState = 'idle' | 'thinking';

export interface SuhailProps {
  /** idle: 2-frame twinkle. thinking: dotted gold halo, 4-frame pulse (BRAND.md §2, §6). */
  state?: SuhailState;
  /** CSS px per art px. Whole numbers only (rounded). */
  scale?: number;
  /** Accessible name. Without it the sprite is decorative (aria-hidden). */
  label?: string;
  reducedMotion?: boolean;
  className?: string;
}

const STAR = star();
const HALO = pixelCircle(10, 10, 10, 'var(--gold)', 15);
const STAR_IN_HALO = shift(STAR, 3, 3);

/** Suhail (Canopus), the app's guide: 15x15 pixel star; 21x21 with the thinking halo. */
export function Suhail({ state = 'idle', scale = 4, label, reducedMotion, className }: SuhailProps) {
  const still = useReducedMotion(reducedMotion);
  const s = wholeScale(scale);
  const thinking = state === 'thinking';
  const box = thinking ? 21 : 15;
  const classes = ['sprite', 'sprite-suhail', `sprite-suhail--${state}`, thinking ? '' : 'sprite-anim', className ?? '']
    .filter(Boolean)
    .join(' ');

  return (
    <svg
      className={classes}
      data-state={state}
      data-motion={thinking ? undefined : 'twinkle'}
      style={thinking ? undefined : motionStyle(still)}
      width={box * s}
      height={box * s}
      viewBox={`0 0 ${box} ${box}`}
      shapeRendering="crispEdges"
      focusable="false"
      {...(label ? { role: 'img', 'aria-label': label } : { 'aria-hidden': true })}
    >
      {thinking ? (
        <>
          <g className="sprite-anim sprite-halo--pulse" data-part="halo" data-motion="pulse" style={motionStyle(still)}>
            <Pixels pixels={HALO} />
          </g>
          <Pixels pixels={STAR_IN_HALO} />
        </>
      ) : (
        <Pixels pixels={STAR} />
      )}
    </svg>
  );
}
