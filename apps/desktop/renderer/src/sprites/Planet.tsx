import { motionStyle, useReducedMotion } from './motion';
import { Pixels } from './Pixels';
import type { PlanetColor } from './art';
import type { BotActivity } from '../galaxy/model';
import { skinArt, type SkinArt } from './trophyArt';

export type PlanetState = 'idle' | 'thinking' | 'waiting' | 'error';
export type PlanetScale = 2 | 3 | 4;

interface PlanetBase {
  /** Fixed per bot, in brand order sky, oasis, rose, gold, ember (BRAND.md §3). */
  color: PlanetColor;
  /** CSS px per art px. The 24x24 frame is 48, 72 or 96 CSS px. */
  scale?: PlanetScale;
  reducedMotion?: boolean;
  className?: string;
  /** A season reward worn by this bot (2026-12-17): drawn over the body, or as moons around it. */
  skin?: SkinArt | undefined;
  /** What the bot is doing right now, drawn as a small prop below the face. */
  activity?: BotActivity | undefined;
}

/** A planet showing a state must say it in words: the caller passes a translated label. */
export type PlanetProps = PlanetBase &
  (
    | { state?: 'idle'; label?: string }
    | { state: Exclude<PlanetState, 'idle'>; label: string }
  );

/** A character's round head centred in a 24x24 frame; ornaments never shift layout. */
const FRAME = 24;
const CX = 12;
const CY = 12;
const R = 6.9;
/** The face aperture's near-black: art tokens are theme-independent, so this is literal. */
const INK = 'var(--art-ink)';

const token = (color: PlanetColor, step: '' | '-hi' | '-lo' = '') => `var(--art-${color}${step})`;

/**
 * The warm terminator: a crescent across the lower-right of the sphere (the light sits
 * top-left). Outer edge rides the sphere, inner edge a wider arc, so the shadow reads
 * engraved rather than a flat fill.
 */
const TERMINATOR = `M17.73 7.98 A${R} ${R} 0 0 1 5.66 14.96 A9.6 9.6 0 0 0 17.73 7.98 Z`;

/** Engraving dots inside the shadowed half, seeded by hand: the stipple, not a texture map. */
const STIPPLE: readonly [number, number, number][] = [
  [16.4, 15.6, 0.42],
  [14.6, 16.9, 0.34],
  [12.3, 17.3, 0.4],
  [10.2, 16.6, 0.3],
  [17.6, 13.4, 0.3],
  [15.5, 17.8, 0.26],
  [8.6, 15.4, 0.26],
];

/**
 * The ornament that makes each body a different silhouette, in brand order:
 * sky wears an arched headset antenna, oasis leaf ears, rose a quill's ink curl,
 * gold a scalloped corona, ember a tilted wide ring (drawn under the body).
 */
function Ornament({ color }: { color: PlanetColor }) {
  switch (color) {
    case 'sky':
      return (
        <g data-part="ornament" fill="none" stroke={token(color, '-lo')} strokeWidth="0.9">
          {/* Headset arch over the crown and the small mast with its tip. */}
          <path d="M6.6 10.4 A7.6 7.6 0 0 1 17.4 10.4" />
          <path d="M12 4.7V3.1" />
          <circle cx="12" cy="2.5" r="0.72" fill={token(color, '-lo')} stroke="none" />
          <rect x="5.9" y="10" width="1.2" height="1.9" rx="0.5" fill={token(color, '-lo')} stroke="none" />
          <rect x="16.9" y="10" width="1.2" height="1.9" rx="0.5" fill={token(color, '-lo')} stroke="none" />
        </g>
      );
    case 'oasis':
      return (
        <g data-part="ornament" fill={token(color, '-lo')}>
          {/* Leaf ears and the small top fin. */}
          <path d="M8.3 5.9 Q5.2 4.9 4.9 1.7 Q7.9 2.4 9.2 5.2 Z" />
          <path d="M15.7 5.9 Q18.8 4.9 19.1 1.7 Q16.1 2.4 14.8 5.2 Z" />
          <path d="M12 4.9 Q10.9 3.4 11.9 1.6 Q13 3.2 12 4.9 Z" fill={token(color, '-hi')} />
        </g>
      );
    case 'rose':
      return (
        <g data-part="ornament" fill="none" stroke={token(color, '-lo')} strokeWidth="0.9" strokeLinecap="round">
          {/* The ink curl: a looped quill off the top-right shoulder. */}
          <path d="M15.4 5.4 C17.8 2.9 20.6 4.4 19.6 7 C18.9 8.8 16.4 8.6 16.3 6.6" />
          <path d="M19.6 7 L21.2 9.6" stroke={token(color, '-hi')} />
        </g>
      );
    case 'gold':
      return (
        <g data-part="ornament" fill={token(color, '-lo')}>
          {/* The scalloped corona: small bumps on the sphere's rim. */}
          {CORONA.map(([x, y], i) => (
            <circle key={i} cx={x} cy={y} r="1.05" />
          ))}
        </g>
      );
    case 'ember':
      return (
        <ellipse
          data-part="ring"
          cx="12"
          cy="12.7"
          rx="10.9"
          ry="3.3"
          transform="rotate(-14 12 12.7)"
          fill="none"
          stroke={token(color, '-lo')}
          strokeWidth="0.85"
        />
      );
  }
}

/** Gold's corona bumps, spaced around the rim at r 7.6, skipping where the face sits. */
const CORONA: readonly [number, number][] = Array.from({ length: 16 }, (_, i) => {
  const a = (i / 16) * Math.PI * 2 + Math.PI / 16;
  return [CX + 7.55 * Math.cos(a), CY + 7.55 * Math.sin(a)] as [number, number];
});

/** The thinking beads: three staggered lights travelling a quiet ring (the halo group turns). */
const BEADS: readonly { r: number; size: number; o: number }[] = [
  { r: 10.2, size: 0.62, o: 1 },
  { r: 10.2, size: 0.46, o: 0.7 },
  { r: 10.2, size: 0.36, o: 0.5 },
];

function Halo({ state }: { state: Exclude<PlanetState, 'idle'> }) {
  if (state === 'thinking') {
    return (
      <g data-part="halo" className="planet-think" fill="var(--gold)">
        {BEADS.map((b, i) => {
          const a = (i / BEADS.length) * Math.PI * 2;
          return <circle key={i} cx={CX + b.r * Math.cos(a)} cy={CY + b.r * Math.sin(a)} r={b.size} opacity={b.o} />;
        })}
      </g>
    );
  }
  // Waiting and error: a still, bright outline — waiting gold, error ember. It holds, it does not pulse.
  return (
    <circle
      data-part="halo"
      cx={CX}
      cy={CY}
      r={10.6}
      fill="none"
      stroke={state === 'waiting' ? 'var(--gold)' : 'var(--ember)'}
      strokeWidth={state === 'waiting' ? 0.7 : 0.8}
      strokeDasharray={state === 'error' ? '2.1 1.4' : undefined}
      opacity={0.95}
    />
  );
}

/** Two warm eye lights in the dark aperture; the error state lays a furrow over them. */
function Face({ state }: { state: PlanetState }) {
  // Idle glances off-centre; thinking holds focus dead ahead; waiting and error face forward too.
  const dx = state === 'idle' ? -0.55 : 0;
  return (
    <g className="planet-face" data-state={state}>
      <rect x={CX - 4.6} y={CY - 2.4} width={9.2} height={5.4} rx={2.7} fill={INK} opacity={0.94} />
      <g className="planet-eyes" data-motion={state === 'idle' ? 'blink' : undefined}>
        <circle cx={CX - 1.9 + dx} cy={CY + 0.2} r={0.86} fill="var(--art-canopus)" />
        <circle cx={CX + 1.9 + dx} cy={CY + 0.2} r={0.86} fill="var(--art-canopus)" />
      </g>
      {state === 'error' && (
        <path
          className="planet-furrow"
          d={`M${CX - 3.4} ${CY - 1.4} L${CX - 0.6} ${CY - 0.7} M${CX + 0.6} ${CY - 0.7} L${CX + 3.4} ${CY - 1.4}`}
          stroke="var(--art-canopus)"
          strokeWidth="0.55"
          strokeLinecap="round"
          fill="none"
        />
      )}
    </g>
  );
}

export function Planet({ color, state = 'idle', scale = 4, label, reducedMotion, className, skin, activity }: PlanetProps) {
  const still = useReducedMotion(reducedMotion);
  const worn = skin ? skinArt(skin) : null;
  const classes = ['sprite', 'sprite-planet', `sprite-planet--${color}`, `sprite-planet--${state}`, skin ? 'sprite-planet--skinned' : '', className ?? '']
    .filter(Boolean)
    .join(' ');

  // Animated parts: thinking's beads travel; idle's face breathes a glance. Still otherwise.
  const animClass = state === 'thinking' ? 'sprite-anim planet-think-spin' : state === 'idle' ? 'sprite-anim planet-breathe' : undefined;
  const animMotion = state === 'thinking' ? 'orbit' : state === 'idle' ? 'glance' : undefined;

  return (
    <svg
      className={classes}
      data-state={state}
      data-still={still || undefined}
      data-activity={activity}
      width={FRAME * scale}
      height={FRAME * scale}
      viewBox={`0 0 ${FRAME} ${FRAME}`}
      focusable="false"
      {...(label ? { role: 'img', 'aria-label': label } : { 'aria-hidden': true })}
    >
      {state !== 'idle' && (
        <g className={animClass} data-motion={animMotion} style={animClass ? motionStyle(still) : undefined}>
          <Halo state={state} />
        </g>
      )}
      {/* Ember's ring sits behind the sphere; the other ornaments ride its rim, drawn over. */}
      {color === 'ember' && <Ornament color={color} />}
      <g data-part="body" className={state === 'idle' ? animClass : undefined} data-motion={state === 'idle' ? animMotion : undefined} style={state === 'idle' ? motionStyle(still) : undefined}>
        <circle cx={CX} cy={CY} r={R} fill={token(color)} />
        <path d={TERMINATOR} fill={token(color, '-lo')} opacity={0.6} />
        {STIPPLE.map(([x, y, r], i) => (
          <circle key={i} cx={x} cy={y} r={r} fill={token(color, '-lo')} opacity={0.5} />
        ))}
        <ellipse cx={CX - 2.7} cy={CY - 3.4} rx={2.5} ry={1.6} transform="rotate(-32 9.3 8.6)" fill={token(color, '-hi')} opacity={0.85} />
        <Face state={state} />
        {worn && !worn.orbits && <Pixels pixels={worn.pixels} />}
      </g>
      {activity === 'reading' && (
        <g data-part="action" stroke={INK} strokeWidth="0.75" fill="var(--art-canopus)" strokeLinejoin="round">
          <path d="M6 15 Q9 14 12 16 Q15 14 18 15 V20 Q15 19 12 21 Q9 19 6 20 Z M12 16V21" />
        </g>
      )}
      {activity === 'writing' && (
        <g
          data-part="action"
          className="sprite-anim planet-act-write"
          style={motionStyle(still)}
          stroke={INK}
          strokeWidth="0.75"
          fill="var(--art-canopus)"
          strokeLinejoin="round"
        >
          <path d="M9 20L10 17L16 11L18 13L12 19Z" />
        </g>
      )}
      {activity === 'completed' && (
        <g data-part="action" stroke="var(--gold)" strokeWidth="1.1" fill="none" strokeLinecap="round" strokeLinejoin="round">
          <path d="M8 17L11 20L17 14" />
        </g>
      )}
      {color !== 'ember' && <Ornament color={color} />}
      {worn?.orbits && (
        <g data-part="moons" data-skin={skin}>
          <Pixels pixels={worn.pixels} />
        </g>
      )}
    </svg>
  );
}
