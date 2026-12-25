import { useEffect, useState } from 'react';
import { fillTemplate } from '../galaxy/model';
import { useT } from '../i18n';
import { LineIcon } from '../icons/LineIcon';
import { formatRate, liveTokensPerSecond } from './speed';

/** How often the meter reads the clock while a reply streams. */
export const LIVE_SPEED_TICK_MS = 500;

/**
 * P11-F4: tokens per second while a reply streams, estimated from its text so far (marked ≈).
 * Ticks only while mounted, so it stops with the stream; silent to screen readers, which would
 * otherwise hear a new number twice a second.
 */
export function LiveSpeed({ text, firstTextAt }: { text: string; firstTextAt: number | null }) {
  const t = useT();
  const [now, setNow] = useState(() => performance.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(performance.now()), LIVE_SPEED_TICK_MS);
    return () => clearInterval(timer);
  }, []);
  const rate = liveTokensPerSecond(text, firstTextAt, now);
  if (rate === null) return null;
  return (
    <p className="live-speed reply-chip" data-kind="speed" aria-hidden="true" title={t('liveSpeedLabel')}>
      <LineIcon name="speed" className="reply-chip-icon" />
      <bdi>{fillTemplate(t('liveSpeed'), { n: formatRate(rate) })}</bdi>
    </p>
  );
}
