import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore, type CSSProperties } from 'react';
import { useReducedMotion } from '../motion/reducedMotion';
import { addPlanet, canDraw, onDrawable, refreshPlanet, type PlanetState, type PlanetView } from './engine';
import { PLANET_LOOKS, type PlanetColor, type PlanetSkin } from './looks';

const SUN: readonly [number, number] = [-0.62, 0.55];
/** How long the plain sphere takes to turn into the first picture: planets.css has the same. */
const ARRIVE_MS = 200;

interface PlanetBase {
  color: PlanetColor;
  /** CSS pixels, square. The body is two thirds of it: the rest is for the glow, the ring and the moons. */
  size?: number;
  /** The bot's id: the same bot turns in step everywhere it is shown. */
  id?: string | undefined;
  /** One moon per helper the bot has working. Seen from 28 pixels up, so in lists and the title bar too. */
  moons?: number;
  /** A season reward this bot wears. */
  skin?: PlanetSkin | null | undefined;
  /** Where the light comes from, y up; the sky points it at the person. */
  sun?: readonly [number, number];
  reducedMotion?: boolean;
  className?: string;
}

/** A planet that shows a state also says it in words: the caller passes the label. */
export type PlanetProps = PlanetBase &
  ({ state?: 'idle'; label?: string } | { state: Exclude<PlanetState, 'idle'>; label: string });

/**
 * A bot, alive: how it turns says what the bot is doing (docs/STYLE.md, "Planets"). The shared
 * painter draws it; until it can, and wherever it cannot, a plain sphere in the same two colours
 * stands there and shows the same states.
 */
export function Planet({ color, size = 34, id, moons = 0, skin = null, sun = SUN, state = 'idle', label, reducedMotion, className }: PlanetProps) {
  const still = useReducedMotion(reducedMotion);
  const canvas = useRef<HTMLCanvasElement>(null);
  const view = useRef<PlanetView | null>(null);
  const live = useSyncExternalStore(onDrawable, canDraw, () => false);
  // plain: no picture yet. arriving: the first one fades in over the plain sphere.
  const [shown, setShown] = useState<'plain' | 'arriving' | 'drawn'>('plain');
  const [sunX, sunY] = sun;
  const key = id ?? `look:${color}:${state}`;

  useLayoutEffect(() => {
    if (!live || !canvas.current) return undefined;
    const now: PlanetView = {
      canvas: canvas.current, key: '', color: 'sky', skin: null, state: 'idle', moons: 0, size: 0, still: true, sun: SUN,
      onDrawn: (early) => setShown(early ? 'drawn' : 'arriving'),
    };
    view.current = now;
    const remove = addPlanet(now);
    return () => {
      remove();
      view.current = null;
      setShown('plain');
    };
  }, [live]);

  useEffect(() => {
    if (shown !== 'arriving') return undefined;
    const timer = setTimeout(() => setShown('drawn'), ARRIVE_MS);
    return () => clearTimeout(timer);
  }, [shown]);

  // After the effect above, so a planet has its real looks before the first frame.
  useLayoutEffect(() => {
    if (!view.current) return;
    Object.assign(view.current, { key, color, skin, state, moons, size, still, sun: [sunX, sunY] as const });
    refreshPlanet(view.current);
  }, [live, key, color, skin, state, moons, size, still, sunX, sunY]);

  const look = PLANET_LOOKS[color];
  const style = { inlineSize: size, blockSize: size, '--deep': look.deep, '--light': look.light } as CSSProperties;
  return (
    <span
      className={`planet${className ? ` ${className}` : ''}`}
      data-color={color}
      data-state={state}
      data-still={still || undefined}
      data-arriving={(live && shown === 'arriving') || undefined}
      data-skin={skin ?? undefined}
      data-moons={moons || undefined}
      style={style}
      {...(label ? { role: 'img', 'aria-label': label } : { 'aria-hidden': true })}
    >
      {!(live && shown === 'drawn') && <span className="planet-plain" data-ring={look.ring || undefined} />}
      {live && <canvas ref={canvas} />}
    </span>
  );
}
