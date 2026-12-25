import { PLANET_LOOKS, type PlanetColor } from './looks';

/** A bot in a line of text, where a planet is too much: a dot in its hue, grey when the bot is gone. */
export function PlanetDot({ color, className = 'speaker-planet' }: { color: PlanetColor | null | undefined; className?: string }) {
  return (
    <span
      className={className}
      data-planet={color ?? 'none'}
      style={color ? { background: PLANET_LOOKS[color].hue } : undefined}
      aria-hidden="true"
    />
  );
}
