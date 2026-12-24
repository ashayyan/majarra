import { useEffect, useState } from 'react';
import type { TrophyView } from '../bridge';
import { fillTemplate } from '../galaxy/model';
import { useT } from '../i18n';
import { LineIcon } from '../icons/LineIcon';
import { SET_NAME, TIER_NAME, TROPHY_NAME, unseenLit } from './model';
import { Moon } from './PlanetMoons';
import type { Trophies } from './useTrophies';

/**
 * A trophy was just earned (2026-12-17): one quiet notice, then calm. It
 * shows once: the trophies count as seen as soon as it appears. It never says what is left to do
 * and never counts a streak. Hidden while the Trophies screen is open, which marks its own new moons.
 */
export function TrophyUnlock({ trophies, paused, onOpen }: { trophies: Trophies; paused: boolean; onOpen: () => void }) {
  const t = useT();
  const [shown, setShown] = useState<TrophyView[]>([]);
  const [taken, setTaken] = useState('');
  const fresh = unseenLit(trophies.state);
  const freshKey = fresh.map((x) => x.id).join(',');
  const { markSeen } = trophies;

  // New ones join the notice as they arrive (set while rendering, as React advises for derived state).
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
  const words = fillTemplate(t(first.tier === 'platinum' ? 'trophyUnlockedPlanet' : 'trophyUnlocked'), { name: t(TROPHY_NAME[first.id]) });
  return (
    <aside className="trophy-unlock">
      <Moon tier={first.tier} lit burst size={22} />
      <p className="trophy-unlock-words" role="status">
        <span className="trophy-unlock-title">{words}</span>
        <span className="trophy-unlock-more">
          {t(SET_NAME[first.set])}, {t(TIER_NAME[first.tier])}
          {more > 0 && <>, {fillTemplate(t('trophyUnlockedMore'), { n: String(more) })}</>}
        </span>
      </p>
      <button
        type="button"
        className="btn btn-small"
        onClick={() => {
          setShown([]);
          onOpen();
        }}
      >
        {t('trophySee')}
      </button>
      <button type="button" className="btn btn-icon" aria-label={t('trophyDismiss')} title={t('trophyDismiss')} onClick={() => setShown([])}>
        <LineIcon name="close" size={16} />
      </button>
    </aside>
  );
}
