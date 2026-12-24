import { useEffect, useId, useRef, useState, type KeyboardEvent } from 'react';
import { TROPHY_SETS, type TrophySet, type TrophyStateView, type TrophyView } from '../bridge';
import { fillTemplate, type BotView } from '../galaxy/model';
import { useT } from '../i18n';
import { LineIcon } from '../icons/LineIcon';
import { GroupTabs } from '../states/GroupTabs';
import { formatCount } from '../usage/format';
import { formatDay, moonsOf, planetOf, SET_LINE, SET_NAME, TIER_NAME, TROPHY_HOW, TROPHY_NAME, unseenLit } from './model';
import { Moon, PlanetMoons } from './PlanetMoons';
import { SeasonPanel } from './SeasonPanel';
import { TrophyProgress } from './TrophyProgress';
import type { Trophies } from './useTrophies';

type TrophyTab = 'trophies' | 'season';
const TABS: readonly TrophyTab[] = ['trophies', 'season'];
const TAB_NAME = { trophies: 'trophiesTab', season: 'seasonTab' } as const;

/** How long a new moon shows as new before it counts as seen. */
const NEW_SEEN_MS = 1_200;

/**
 * Trophies and the season (2026-12-17, planets and moons since 2026-12-24). Four planets, a moon for
 * every trophy a real result earned, and the season's free rewards to wear. No streaks, no countdown,
 * nothing to buy, nothing random.
 */
export function TrophiesScreen({ trophies, bots, onClose }: { trophies: Trophies; bots: readonly BotView[]; onClose: () => void }) {
  const t = useT();
  const titleId = useId();
  const heading = useRef<HTMLHeadingElement>(null);
  const { state, failed, refresh } = trophies;

  useEffect(() => {
    heading.current?.focus();
    refresh();
  }, [refresh]);

  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key !== 'Escape' || e.defaultPrevented) return;
    e.preventDefault();
    onClose();
  };

  return (
    <section className="view trophies-screen" aria-labelledby={titleId} onKeyDown={onKeyDown}>
      <header className="view-head">
        <div>
          <h2 id={titleId} ref={heading} tabIndex={-1}>
            {t('trophiesTitle')}
          </h2>
          <p>{t('trophiesIntro')}</p>
        </div>
        <button type="button" className="btn btn-quiet trophies-back" onClick={onClose} aria-keyshortcuts="Escape">
          <LineIcon name="chevron" className="trophies-back-mark" />
          {t('connBack')}
        </button>
      </header>
      {state === null && failed ? (
        <div className="trophies-failed" role="alert">
          <p>{t('trophiesLoadFailed')}</p>
          <button type="button" className="btn" onClick={refresh}>
            {t('trophiesTryAgain')}
          </button>
        </div>
      ) : state === null ? (
        <p className="trophies-loading" role="status">
          {t('trophiesLoading')}
        </p>
      ) : (
        <GroupTabs
          groups={TABS}
          names={TAB_NAME}
          label={t('trophiesTabs')}
          panels={{
            trophies: <MoonsPanel state={state} markSeen={trophies.markSeen} />,
            season: <SeasonPanel state={state} bots={bots} equip={trophies.equip} />,
          }}
        />
      )}
    </section>
  );
}

const earnedIn = (trophies: readonly TrophyView[]) => trophies.filter((x) => x.earnedAt !== null).length;

function MoonsPanel({ state, markSeen }: { state: TrophyStateView; markSeen: (ids: TrophyView['id'][]) => void }) {
  const t = useT();
  const listId = useId();
  // Moons earned since the last look show as new once here, then count as seen.
  const [fresh] = useState(() => new Set<string>(unseenLit(state).map((x) => x.id)));
  const [set, setSet] = useState<TrophySet>(() => unseenLit(state)[0]?.set ?? TROPHY_SETS[0]);
  useEffect(() => {
    if (fresh.size === 0) return undefined;
    const timer = setTimeout(() => markSeen([...fresh] as TrophyView['id'][]), NEW_SEEN_MS);
    return () => clearTimeout(timer);
  }, [fresh, markSeen]);

  const moons = state.trophies.filter((x) => x.tier !== 'platinum');
  const planets = state.trophies.filter((x) => x.tier === 'platinum');
  const planet = planetOf(state.trophies, set);

  return (
    <div className="trophies-panel">
      <p className="trophies-lead">
        {fillTemplate(t('trophiesLit'), {
          moons: formatCount(earnedIn(moons)),
          allMoons: formatCount(moons.length),
          planets: formatCount(earnedIn(planets)),
          allPlanets: formatCount(planets.length),
        })}
      </p>
      <div className="trophy-planets" role="group" aria-label={t('trophyPlanets')}>
        {TROPHY_SETS.map((one) => {
          const own = moonsOf(state.trophies, one);
          return (
            <button key={one} type="button" className="trophy-planet" aria-pressed={one === set} aria-controls={listId} onClick={() => setSet(one)}>
              <PlanetMoons set={one} trophies={state.trophies} fresh={fresh} />
              <span className="trophy-planet-name">{t(SET_NAME[one])}</span>{' '}
              <span className="trophy-planet-count">
                {fillTemplate(t('trophyMoonCount'), { done: formatCount(earnedIn(own)), total: formatCount(own.length) })}
              </span>
            </button>
          );
        })}
      </div>
      <section id={listId} className="view-part trophy-set" data-set={set} aria-labelledby={`${listId}-name`}>
        <div className="trophy-set-head">
          <h3 id={`${listId}-name`}>{t(SET_NAME[set])}</h3>
          <p>{t(SET_LINE[set])}</p>
        </div>
        <ul className="trophy-list">
          {[...moonsOf(state.trophies, set), ...(planet ? [planet] : [])].map((x) => (
            <TrophyRow key={x.id} trophy={x} fresh={fresh.has(x.id)} />
          ))}
        </ul>
      </section>
      <p className="trophies-private">{t('trophiesPrivate')}</p>
    </div>
  );
}

function TrophyRow({ trophy: x, fresh }: { trophy: TrophyView; fresh: boolean }) {
  const t = useT();
  const earned = x.earnedAt !== null;
  return (
    <li className="trophy-row" data-earned={earned || undefined}>
      {x.tier === 'platinum' ? <span className="trophy-planet-mark" data-lit={earned || undefined} aria-hidden="true" /> : <Moon tier={x.tier} lit={earned} />}
      <span className="trophy-row-words">
        <span className="trophy-row-name">
          {t(TROPHY_NAME[x.id])}
          <span className="trophy-row-tier">, {t(TIER_NAME[x.tier])}</span>
          {fresh && <span className="tag trophy-row-new">{t('trophyNew')}</span>}
        </span>
        <span className="trophy-row-how">{t(TROPHY_HOW[x.id])}</span>
      </span>
      <span className="trophy-row-end">
        {earned
          ? fillTemplate(t('trophyEarnedOn'), { day: formatDay(x.earnedAt ?? '') })
          : x.progress && <TrophyProgress done={x.progress.done} goal={x.progress.goal} label={t(TROPHY_NAME[x.id])} />}
      </span>
    </li>
  );
}
