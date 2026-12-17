import { useEffect, useState } from 'react';
import type { TrophyView } from '../bridge';
import { fillTemplate } from '../galaxy/model';
import { useT } from '../i18n';
import { TrophyStar } from '../sprites';
import { SET_NAME, TIER_NAME, TROPHY_NAME, unseenLit } from './model';
import type { Trophies } from './useTrophies';

/**
 * A trophy was just earned (2026-12-17): one quiet notice with one star-burst, then calm. It
 * shows once: the trophies count as seen as soon as it appears. It never says what is left to do
 * and never counts a streak. Hidden while the Trophies screen is open, which bursts its own stars.
 */
export function TrophyUnlock({ trophies, paused, onOpen }: { trophies: Trophies; paused: boolean; onOpen: () => void }) {
  const t = useT();
  const [shown, setShown] = useState<TrophyView[]>([]);
  const [taken, setTaken] = useState('');
  const fresh = unseenLit(trophies.state);
  const freshKey = fresh.map((x) => x.id).join(',');
  const { markSeen } = trophies;

  // New stars join the notice as they arrive (set while rendering, as React advises for derived state).
  if (!paused && freshKey !== '' && freshKey !== taken) {
    setTaken(freshKey);
    setShown((now) => [...now.filter((x) => !fresh.some((f) => f.id === x.id)), ...fresh]);
  }

  // Shown once: they count as seen as soon as the notice has them.
  useEffect(() => {
    if (!paused && freshKey !== '') markSeen(freshKey.split(',') as TrophyView['id'][]);
  }, [freshKey, paused, markSeen]);

  const first = shown[0];
  if (paused || !first) return null;
  const more = shown.length - 1;
  return (
    <aside className="trophy-unlock" role="status" aria-live="polite">
      <TrophyStar tier={first.tier} lit burst scale={3} className="trophy-unlock-star" />
      <p className="trophy-unlock-words">
        <span className="trophy-unlock-title">{fillTemplate(t('trophyUnlocked'), { name: t(TROPHY_NAME[first.id]) })}</span>
        <span className="sand small">
          {t(SET_NAME[first.set])} · {t(TIER_NAME[first.tier])}
          {more > 0 && <> · {fillTemplate(t('trophyUnlockedMore'), { n: String(more) })}</>}
        </span>
      </p>
      <button
        type="button"
        className="btn btn-ghost btn-small"
        onClick={() => {
          setShown([]);
          onOpen();
        }}
      >
        {t('trophySee')}
      </button>
      <button type="button" className="btn btn-ghost btn-small" onClick={() => setShown([])}>
        {t('trophyDismiss')}
      </button>
    </aside>
  );
}
