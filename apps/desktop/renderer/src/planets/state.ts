import type { PlanetState } from './engine';

const STATES: Readonly<Record<string, PlanetState>> = {
  thinking: 'thinking',
  working: 'thinking',
  running: 'thinking',
  waiting: 'waiting',
  error: 'error',
  failed: 'error',
  paused: 'error',
  limit: 'error',
};

/**
 * How a bot's planet shows what the bot is doing: it spins at work, goes into eclipse when it needs
 * the person, and turns grey and still once it stopped, paused or reached its limit. Anything else
 * is a planet at rest.
 */
export const botPlanetState = (state: string | null | undefined): PlanetState => STATES[state ?? ''] ?? 'idle';
