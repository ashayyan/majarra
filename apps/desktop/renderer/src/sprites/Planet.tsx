import { pixelCircle, pixelRing, planetArt, shift, type Pixel, type PlanetColor } from './art';
import { motionStyle, useReducedMotion } from './motion';
import { Pixels } from './Pixels';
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
}

/** A planet showing a state must say it in words: the caller passes a translated label. */
export type PlanetProps = PlanetBase &
  (
    | { state?: 'idle'; label?: string }
    | { state: Exclude<PlanetState, 'idle'>; label: string }
  );

/** 16x16 planet centred in a 24x24 frame, so halos never shift layout between states. */
const FRAME = 24;
const INSET = 4;
const C = (FRAME - 1) / 2;

const HALOS: Record<Exclude<PlanetState, 'idle'>, Pixel[]> = {
  // Thinking: dotted gold halo that pulses (board's thinkdemo).
  thinking: pixelCircle(C, C, 11, 'var(--gold)', 12),
  // Waiting for you: a solid gold ring (UX.md §2), still.
  waiting: pixelRing(C, 11, 'var(--gold)'),
  // Error: a solid ember ring, still.
  error: pixelRing(C, 11, 'var(--ember)'),
};

const ART = new Map<PlanetColor, { body: Pixel[]; ring: Pixel[] | null }>();
function artFor(color: PlanetColor) {
  let art = ART.get(color);
  if (!art) {
    const raw = planetArt(color);
    art = { body: shift(raw.body, INSET, INSET), ring: raw.ring && shift(raw.ring, INSET, INSET) };
    ART.set(color, art);
  }
  return art;
}

export function Planet({ color, state = 'idle', scale = 4, label, reducedMotion, className, skin }: PlanetProps) {
  const still = useReducedMotion(reducedMotion);
  const { body, ring } = artFor(color);
  const halo = state === 'idle' ? null : HALOS[state];
  const pulsing = state === 'thinking';
  const worn = skin ? skinArt(skin) : null;
  const classes = ['sprite', 'sprite-planet', `sprite-planet--${color}`, `sprite-planet--${state}`, skin ? 'sprite-planet--skinned' : '', className ?? '']
    .filter(Boolean)
    .join(' ');

  return (
    <svg
      className={classes}
      data-state={state}
      data-still={still || undefined}
      width={FRAME * scale}
      height={FRAME * scale}
      viewBox={`0 0 ${FRAME} ${FRAME}`}
      shapeRendering="crispEdges"
      focusable="false"
      {...(label ? { role: 'img', 'aria-label': label } : { 'aria-hidden': true })}
    >
      {halo && (
        <g
          data-part="halo"
          className={pulsing ? 'sprite-anim sprite-halo--pulse' : undefined}
          data-motion={pulsing ? 'pulse' : undefined}
          style={pulsing ? motionStyle(still) : undefined}
        >
          <Pixels pixels={halo} />
        </g>
      )}
      <g data-part="body">
        <Pixels pixels={body} />
        {worn && !worn.orbits && <Pixels pixels={worn.pixels} />}
      </g>
      {ring && (
        <g data-part="ring">
          <Pixels pixels={ring} />
        </g>
      )}
      {worn?.orbits && (
        <g data-part="moons" data-skin={skin}>
          <Pixels pixels={worn.pixels} />
        </g>
      )}
    </svg>
  );
}
