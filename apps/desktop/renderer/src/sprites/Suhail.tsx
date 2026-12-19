import { motionStyle, useReducedMotion } from './motion';
import { wholeScale } from './Pixels';

export type SuhailState = 'idle' | 'thinking';

export interface SuhailProps {
  /** idle: rays turn slowly. thinking: the gold halo joins in (BRAND.md §2, §6). */
  state?: SuhailState;
  /** CSS px per art px. Whole numbers only (rounded). */
  scale?: number;
  /** Accessible name. Without it the sprite is decorative (aria-hidden). */
  label?: string;
  reducedMotion?: boolean;
  className?: string;
}

const BOX = 15;
const HALO_BOX = 21;
const C = BOX / 2;

/**
 * The alternating curved rays: twelve fine strokes around the core, every other one
 * swept a touch further and curved the other way, like a line engraving's corona.
 * The whole ring turns once in about a minute through CSS (sprites.css).
 */
const RAYS: readonly { d: string; w: number }[] = Array.from({ length: 12 }, (_, i) => {
  const a = (i / 12) * Math.PI * 2;
  const long = i % 2 === 0;
  const r0 = 4.9;
  const r1 = long ? 6.9 : 6.2;
  const bend = long ? 0.16 : -0.12;
  const [x0, y0] = [C + r0 * Math.cos(a), C + r0 * Math.sin(a)];
  const [x1, y1] = [C + r1 * Math.cos(a + bend), C + r1 * Math.sin(a + bend)];
  const [cx, cy] = [C + (r1 + 0.4) * Math.cos(a + bend / 2), C + (r1 + 0.4) * Math.sin(a + bend / 2)];
  return { d: `M${x0.toFixed(2)} ${y0.toFixed(2)} Q${cx.toFixed(2)} ${cy.toFixed(2)} ${x1.toFixed(2)} ${y1.toFixed(2)}`, w: long ? 0.42 : 0.32 };
});

/** Suhail, the guide sun: a warm ivory core in a softly turning engraved corona. 15x15, 21x21 thinking. */
export function Suhail({ state = 'idle', scale = 4, label, reducedMotion, className }: SuhailProps) {
  const still = useReducedMotion(reducedMotion);
  const s = wholeScale(scale);
  const thinking = state === 'thinking';
  const box = thinking ? HALO_BOX : BOX;
  const shift = thinking ? (HALO_BOX - BOX) / 2 : 0;
  const classes = ['sprite', 'sprite-suhail', `sprite-suhail--${state}`, className ?? ''].filter(Boolean).join(' ');

  return (
    <svg
      className={classes}
      data-state={state}
      width={box * s}
      height={box * s}
      viewBox={`0 0 ${box} ${box}`}
      focusable="false"
      {...(label ? { role: 'img', 'aria-label': label } : { 'aria-hidden': true })}
    >
      <g transform={`translate(${shift} ${shift})`}>
        {thinking && (
          <circle
            data-part="halo"
            className="sprite-anim sprite-halo--pulse"
            data-motion="pulse"
            style={motionStyle(still)}
            cx={C}
            cy={C}
            r={6.8}
            fill="none"
            stroke="var(--gold)"
            strokeWidth="0.5"
            strokeDasharray="0.8 2.4"
            strokeLinecap="round"
          />
        )}
        {/* The breathing corona wash behind the rays. */}
        <circle cx={C} cy={C} r={5.6} fill="var(--art-gold)" opacity={0.14} />
        <g className="sprite-anim sprite-suhail-rays" data-motion="turn" style={motionStyle(still)}>
          {RAYS.map((ray, i) => (
            <path key={i} d={ray.d} fill="none" stroke="var(--art-gold)" strokeWidth={ray.w} strokeLinecap="round" opacity={0.9} />
          ))}
        </g>
        <circle cx={C} cy={C} r={4.1} fill="var(--art-gold)" />
        <circle cx={C} cy={C} r={4.1} fill="none" stroke="var(--art-gold-lo)" strokeWidth="0.3" opacity={0.6} />
        {/* Two eye highlights in a dark face, so Suhail reads as the guide, not a lamp. */}
        <rect x={C - 2.6} y={C - 1.2} width={5.2} height={3.1} rx={1.55} fill="var(--art-ink)" opacity={0.92} />
        <circle cx={C - 1.05} cy={C + 0.25} r={0.5} fill="var(--art-canopus)" />
        <circle cx={C + 1.05} cy={C + 0.25} r={0.5} fill="var(--art-canopus)" />
      </g>
    </svg>
  );
}
