import { useLayoutEffect, useRef, useState, type CSSProperties } from 'react';
import { useReducedMotion } from '../sprites/motion';
import { addPlanet, canDraw, refreshPlanet, type PlanetState, type PlanetView } from './engine';
import { PLANET_LOOKS, type PlanetColor } from './looks';

const SUN: readonly [number, number] = [-0.62, 0.55];

interface PlanetBase {
  color: PlanetColor;
  /** CSS pixels, square. */
  size?: number;
  /** The bot's id: the same bot turns in step everywhere it is shown. */
  id?: string | undefined;
  /** One moon per helper the bot has working. */
  moons?: number;
  /** Where the light comes from, y up; the sky points it at the person. */
  sun?: readonly [number, number];
  reducedMotion?: boolean;
  className?: string;
}

/** A planet that shows a state also says it in words: the caller passes the label. */
export type PlanetProps = PlanetBase &
  ({ state?: 'idle'; label?: string } | { state: Exclude<PlanetState, 'idle'>; label: string });

/** A bot, alive: how it turns says what the bot is doing (docs/STYLE.md, "Planets"). */
export function Planet({ color, size = 34, id, moons = 0, sun = SUN, state = 'idle', label, reducedMotion, className }: PlanetProps) {
  const still = useReducedMotion(reducedMotion);
  const canvas = useRef<HTMLCanvasElement>(null);
  const view = useRef<PlanetView | null>(null);
  const [drawn] = useState(canDraw);
  const [sunX, sunY] = sun;

  useLayoutEffect(() => {
    if (!canvas.current) return;
    const next = view.current ?? { canvas: canvas.current, key: '', color, state, moons, size, still, sun: SUN };
    const first = view.current === null;
    view.current = Object.assign(next, { key: id ?? `look:${color}:${state}`, color, state, moons, size, still, sun: [sunX, sunY] as const });
    if (!first) refreshPlanet(next);
  }, [color, state, moons, size, still, id, sunX, sunY]);

  useLayoutEffect(() => {
    const now = view.current;
    if (!now) return;
    const remove = addPlanet(now);
    return () => {
      remove();
      view.current = null;
    };
  }, []);

  const look = PLANET_LOOKS[color];
  const style = { inlineSize: size, blockSize: size, '--deep': look.deep, '--light': look.light } as CSSProperties;
  return (
    <span
      className={`planet${className ? ` ${className}` : ''}`}
      data-color={color}
      data-state={state}
      data-still={still || undefined}
      style={style}
      {...(label ? { role: 'img', 'aria-label': label } : { 'aria-hidden': true })}
    >
      {drawn ? <canvas ref={canvas} /> : <span className="planet-plain" />}
    </span>
  );
}
