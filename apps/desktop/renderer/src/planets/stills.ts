import type { PlanetState } from './engine';
import type { PlanetColor } from './looks';

/** Pictures the painter drew itself (scripts/bake-planets.mjs): each planet at rest, and in eclipse. */
const FILES = import.meta.glob<string>('./stills/*.webp', { eager: true, query: '?url', import: 'default' });

/** The picture of a planet that stands in until it is drawn. The grey of a stopped one is in planets.css. */
export const stillOf = (color: PlanetColor, state: PlanetState): string =>
  FILES[`./stills/${color}${state === 'waiting' ? '-waiting' : ''}.webp`] ?? '';
