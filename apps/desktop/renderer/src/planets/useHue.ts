import { useCallback, useLayoutEffect, useRef } from 'react';
import { NEUTRAL_HUE, PLANET_LOOKS, type PlanetColor } from './looks';

/**
 * Tints the element it is given with a bot's hue: `<section ref={useHue(bot.avatar)}>`. With no bot
 * the element keeps the neutral hue of the rest of the app.
 */
export function useHue(avatar: PlanetColor | null): (el: HTMLElement | null) => void {
  const at = useRef<HTMLElement | null>(null);
  const hue = avatar ? PLANET_LOOKS[avatar].hue : NEUTRAL_HUE;
  useLayoutEffect(() => {
    at.current?.style.setProperty('--hue', hue);
  }, [hue]);
  return useCallback(
    (el: HTMLElement | null) => {
      at.current = el;
      el?.style.setProperty('--hue', hue);
    },
    [hue],
  );
}
