import type { CSSProperties } from 'react';

/**
 * The person's own sun: beside the app's name, and wherever "You" stands among the bots. Nothing
 * else is a sun, so yellow light always means the person.
 */
export function Sun({ size = 20, glow = false, className }: { /** CSS pixels across the bright disc. */ size?: number; /** The wide light it has in the middle of a sky. */ glow?: boolean; className?: string }) {
  return (
    <span
      className={className ? `sun ${className}` : 'sun'}
      data-glow={glow || undefined}
      style={{ '--sun-size': `${size}px` } as CSSProperties}
      aria-hidden="true"
    />
  );
}
