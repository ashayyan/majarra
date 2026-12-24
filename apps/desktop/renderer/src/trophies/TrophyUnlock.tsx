import { useEffect, useState } from 'react';
import type { TrophyView } from '../bridge';
import { fillTemplate } from '../galaxy/model';
import { useT } from '../i18n';
import { useNoticesShown } from '../shell/NoticeTray';
import { SET_NAME, TIER_NAME, TROPHY_NAME, unseenLit } from './model';
import { Moon } from './PlanetMoons';
import type { Trophies } from './useTrophies';

/**
 * A trophy was just earned (2026-12-17): one quiet notice in the notices' tray, then calm. It
 * shows once: the trophies count as seen as soon as it appears, not while it stands behind another. It never says what is left to do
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

  const first = shown[0];
  const visible = useNoticesShown('trophies', first && !paused ? 1 : 0) > 0;

  // Shown once: they count as seen as soon as the notice with them is on screen.
  useEffect(() => {
    if (visible && freshKey !== '') markSeen(freshKey.split(',') as TrophyView['id'][]);
  }, [freshKey, visible, markSeen]);

  if (!visible || !first) return null;
  const more = shown.length - 1;
  const words = fillTemplate(t(first.tier === 'platinum' ? 'trophyUnlockedPlanet' : 'trophyUnlocked'), { name: t(TROPHY_NAME[first.id]) });
  return (
    <section className="trophy-unlock" aria-label={t('trophyNoticeLabel')}>
      <div className="suhail-note">
        <Moon tier={first.tier} lit burst size={18} />
        <div className="suhail-note-body">
          <div role="status">
            <p className="suhail-note-text">{words}</p>
            <p className="suhail-note-aside">
              {t(SET_NAME[first.set])}, {t(TIER_NAME[first.tier])}
              {more > 0 && <>, {fillTemplate(t('trophyUnlockedMore'), { n: String(more) })}</>}
            </p>
          </div>
          <span className="notice-actions">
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
            <button type="button" className="btn btn-quiet btn-small" onClick={() => setShown([])}>
              {t('trophyDismiss')}
            </button>
          </span>
        </div>
      </div>
    </section>
  );
}
