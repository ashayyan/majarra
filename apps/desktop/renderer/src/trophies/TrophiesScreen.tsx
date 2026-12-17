import { useEffect, useId, useRef, useState, type KeyboardEvent } from 'react';
import { rewardKind, TROPHY_SETS, type SeasonRewardId, type TrophyStateView, type TrophyView } from '../bridge';
import { fillTemplate, type BotView } from '../galaxy/model';
import { useLocale, useT, type Locale } from '../i18n';
import { useCountUp } from '../motion/useCountUp';
import { GroupTabs } from '../states/GroupTabs';
import { PixelIcon, RewardArt, TrophyStar } from '../sprites';
import { formatCount } from '../usage/format';
import { ConstellationArt } from './ConstellationArt';
import {
  CHALLENGE_NAME,
  REWARD_KIND_NAME,
  REWARD_NAME,
  SET_LINE,
  SET_NAME,
  seasonName,
  TIER_NAME,
  TROPHY_HOW,
  TROPHY_NAME,
  unseenLit,
} from './model';
import type { Trophies } from './useTrophies';

type TrophyTab = 'trophies' | 'season';
const TABS: readonly TrophyTab[] = ['trophies', 'season'];
const TAB_NAME = { trophies: 'trophiesTab', season: 'seasonTab' } as const;

/** How long a fresh star's burst plays before it counts as seen. */
const BURST_SEEN_MS = 1_200;

const DAYS = new Map<Locale, Intl.DateTimeFormat>();
/** A day as "14 December" (Western digits, BRAND.md §6). */
export function formatDay(day: string, locale: Locale): string {
  let f = DAYS.get(locale);
  if (!f) {
    f = new Intl.DateTimeFormat(locale === 'ar' ? 'ar-u-nu-latn' : 'en-GB', { day: 'numeric', month: 'long', timeZone: 'UTC' });
    DAYS.set(locale, f);
  }
  const at = Date.parse(day.length === 10 ? `${day}T00:00:00Z` : day);
  return Number.isFinite(at) ? f.format(at) : day;
}

/**
 * Trophies and the season pass (2026-12-17). Two tabs: the four constellations, each star a
 * trophy earned by a real result, and the season's free track of challenges with its cosmetic
 * rewards to wear. No streaks, no countdown, nothing to buy, nothing random.
 */
export function TrophiesScreen({
  trophies,
  bots,
  onClose,
}: {
  trophies: Trophies;
  bots: readonly BotView[];
  onClose: () => void;
}) {
  const t = useT();
  const titleId = useId();
  const heading = useRef<HTMLHeadingElement>(null);
  const { state, refresh } = trophies;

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
    <section className="connections trophies-screen" aria-labelledby={titleId} onKeyDown={onKeyDown}>
      <header className="connections-head">
        <div className="connections-head-words">
          <h2 id={titleId} className="connections-title" ref={heading} tabIndex={-1}>
            {t('trophiesTitle')}
          </h2>
          <p className="sand small">{t('trophiesIntro')}</p>
        </div>
        <button type="button" className="btn btn-ghost connections-back" onClick={onClose} aria-keyshortcuts="Escape">
          <PixelIcon name="chevron" scale={2} className="connections-back-mark" />
          {t('connBack')}
        </button>
      </header>
      {state === null ? (
        <p className="sand small" role="status">
          {t('trophiesLoading')}
        </p>
      ) : (
        <GroupTabs
          groups={TABS}
          names={TAB_NAME}
          label={t('trophiesTabs')}
          panels={{
            trophies: <TrophiesPanel state={state} markSeen={trophies.markSeen} />,
            season: <SeasonPanel state={state} bots={bots} equip={trophies.equip} />,
          }}
        />
      )}
    </section>
  );
}

function Progress({ done, goal, label }: { done: number; goal: number; label: string }) {
  const locale = useLocale();
  const t = useT();
  return (
    <span className="trophy-progress">
      <span className="trophy-progress-words">
        {fillTemplate(t('trophyProgress'), { done: formatCount(done, locale), goal: formatCount(goal, locale) })}
      </span>
      <span className="trophy-progress-bar" role="progressbar" aria-label={label} aria-valuemin={0} aria-valuemax={goal} aria-valuenow={done}>
        <span className="trophy-progress-fill" style={{ ['--fill' as string]: String(goal > 0 ? done / goal : 0) }} />
      </span>
    </span>
  );
}

function TrophiesPanel({ state, markSeen }: { state: TrophyStateView; markSeen: (ids: TrophyView['id'][]) => void }) {
  const t = useT();
  const locale = useLocale();
  // Stars earned since last look burst once here, then count as seen.
  const [fresh] = useState(() => new Set(unseenLit(state).map((x) => x.id)));
  useEffect(() => {
    if (fresh.size === 0) return undefined;
    const timer = setTimeout(() => markSeen([...fresh] as TrophyView['id'][]), BURST_SEEN_MS);
    return () => clearTimeout(timer);
  }, [fresh, markSeen]);
  const lit = state.trophies.filter((x) => x.earnedAt !== null).length;
  const shown = Math.round(useCountUp(lit));

  return (
    <div className="trophies-panel">
      <p className="trophies-summary">
        {fillTemplate(t('trophiesLit'), { lit: formatCount(shown, locale), total: formatCount(state.trophies.length, locale) })}
      </p>
      <div className="trophy-sets">
        {TROPHY_SETS.map((set) => {
          const inSet = state.trophies.filter((x) => x.set === set);
          const platinum = inSet.some((x) => x.tier === 'platinum' && x.earnedAt !== null);
          const nameId = `trophy-set-${set}`;
          return (
            <article key={set} className="trophy-set" data-set={set} data-lit={platinum || undefined} aria-labelledby={nameId}>
              <h3 id={nameId} className="trophy-set-name">
                {t(SET_NAME[set])}
              </h3>
              <p className="sand small">{t(SET_LINE[set])}</p>
              <div className="trophy-set-sky">
                <ConstellationArt set={set} trophies={inSet} fresh={fresh} />
              </div>
              <ul className="trophy-list">
                {inSet.map((x) => {
                  const earned = x.earnedAt !== null;
                  return (
                    <li key={x.id} className="trophy-row" data-earned={earned || undefined} data-fresh={fresh.has(x.id) || undefined}>
                      <TrophyStar tier={x.tier} lit={earned} scale={2} burst={fresh.has(x.id)} className="trophy-row-star" />
                      <span className="trophy-row-words">
                        <span className="trophy-row-name">
                          {t(TROPHY_NAME[x.id])}
                          <span className="trophy-row-tier"> · {t(TIER_NAME[x.tier])}</span>
                        </span>
                        <span className="sand small">
                          {earned
                            ? fillTemplate(t('trophyEarnedOn'), { day: formatDay(x.earnedAt ?? '', locale) })
                            : t(TROPHY_HOW[x.id])}
                        </span>
                        {!earned && x.progress && <Progress done={x.progress.done} goal={x.progress.goal} label={t(TROPHY_NAME[x.id])} />}
                      </span>
                    </li>
                  );
                })}
              </ul>
            </article>
          );
        })}
      </div>
      <p className="sand small trophies-private">{t('trophiesPrivate')}</p>
    </div>
  );
}

function SeasonPanel({
  state,
  bots,
  equip,
}: {
  state: TrophyStateView;
  bots: readonly BotView[];
  equip: Trophies['equip'];
}) {
  const t = useT();
  const locale = useLocale();
  const { season } = state;
  const points = Math.round(useCountUp(season.points));
  const last = season.track.at(-1)?.points ?? 1;
  const next = season.track.find((s) => !state.owned.includes(s.reward) && s.points > season.points);
  const [note, setNote] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const open = season.challenges.filter((c) => c.doneAt === null);
  const done = season.challenges.filter((c) => c.doneAt !== null);

  const wear = async (request: Parameters<Trophies['equip']>[0]) => {
    setBusy(true);
    setNote(null);
    const ok = await equip(request);
    setBusy(false);
    setNote(ok ? t('rewardWorn') : t('rewardWearFailed'));
  };

  return (
    <div className="season-panel">
      <header className="season-head">
        <h3 className="season-name">
          {fillTemplate(t('seasonHeading'), { n: formatCount(season.number, locale), name: t(seasonName(season.number)) })}
        </h3>
        <p className="sand small">
          {fillTemplate(t('seasonDates'), { from: formatDay(season.startsOn, locale), to: formatDay(season.endsOn, locale) })}
        </p>
        <p className="sand small">{t('seasonPromise')}</p>
        <p className="season-points" aria-label={fillTemplate(t('seasonPointsLabel'), { n: formatCount(season.points, locale) })}>
          <span className="season-points-number">{formatCount(points, locale)}</span>
          <span className="season-points-word">{t('seasonPoints')}</span>
        </p>
      </header>

      <section className="season-track-wrap" aria-label={t('seasonTrack')}>
        <div className="season-track-line" aria-hidden="true">
          <span className="season-track-fill" style={{ ['--fill' as string]: String(Math.min(1, season.points / last)) }} />
        </div>
        <ol className="season-track">
          {season.track.map((step) => {
            const owned = state.owned.includes(step.reward);
            return (
              <li key={step.reward} className="season-step" data-owned={owned || undefined} data-next={next?.reward === step.reward || undefined}>
                <span className="season-step-art">
                  <RewardArt id={step.reward} scale={2} />
                </span>
                <span className="season-step-name">{t(REWARD_NAME[step.reward])}</span>
                <span className="sand small">
                  {owned ? t('seasonStepOwned') : fillTemplate(t('seasonStepAt'), { n: formatCount(step.points, locale) })}
                </span>
              </li>
            );
          })}
        </ol>
      </section>

      <section className="season-wardrobe" aria-labelledby="season-wardrobe-title">
        <h3 id="season-wardrobe-title" className="field-label">
          {t('seasonWardrobe')}
        </h3>
        {state.owned.length === 0 ? (
          <p className="sand small">{t('seasonWardrobeEmpty')}</p>
        ) : (
          <ul className="season-owned">
            {state.owned.map((id) => (
              <OwnedReward key={id} id={id} state={state} bots={bots} busy={busy} onWear={wear} />
            ))}
          </ul>
        )}
        <p role="status" className="documents-note">
          {note}
        </p>
      </section>

      <section aria-labelledby="season-challenges-title">
        <h3 id="season-challenges-title" className="field-label">
          {fillTemplate(t('seasonChallenges'), { done: formatCount(done.length, locale), total: formatCount(season.challenges.length, locale) })}
        </h3>
        <ul className="season-challenges">
          {[...open, ...done].map((c) => (
            <li key={c.id} className="season-challenge" data-done={c.doneAt !== null || undefined}>
              <span className="season-challenge-points">{fillTemplate(t('seasonChallengePoints'), { n: formatCount(c.points, locale) })}</span>
              <span className="season-challenge-words">
                <span className="season-challenge-name">{t(CHALLENGE_NAME[c.id])}</span>
                {c.doneAt !== null ? (
                  <span className="sand small">{fillTemplate(t('seasonChallengeDone'), { day: formatDay(c.doneAt, locale) })}</span>
                ) : (
                  c.progress.goal > 1 && <Progress done={c.progress.done} goal={c.progress.goal} label={t(CHALLENGE_NAME[c.id])} />
                )}
              </span>
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}

function OwnedReward({
  id,
  state,
  bots,
  busy,
  onWear,
}: {
  id: SeasonRewardId;
  state: TrophyStateView;
  bots: readonly BotView[];
  busy: boolean;
  onWear: (request: Parameters<Trophies['equip']>[0]) => Promise<void>;
}) {
  const t = useT();
  const kind = rewardKind(id);
  const name = t(REWARD_NAME[id]);
  return (
    <li className="season-owned-item" data-kind={kind}>
      <span className="season-step-art">
        <RewardArt id={id} scale={2} />
      </span>
      <span className="season-owned-words">
        <span className="season-step-name">{name}</span>
        <span className="sand small">{t(REWARD_KIND_NAME[kind])}</span>
      </span>
      {kind === 'theme' ? (
        <button
          type="button"
          className="btn btn-ghost btn-small"
          aria-pressed={state.equipped.theme === id}
          disabled={busy}
          onClick={() => void onWear({ kind: 'theme', item: state.equipped.theme === id ? null : id })}
        >
          {state.equipped.theme === id ? t('rewardThemeInUse') : t('rewardUseTheme')}
        </button>
      ) : bots.length === 0 ? (
        <span className="sand small">{t('rewardNoBots')}</span>
      ) : (
        <span className="season-wear-on" role="group" aria-label={fillTemplate(t('rewardWearOn'), { name })}>
          {bots.map((bot) => {
            const slot = kind === 'skin' ? state.equipped.skins : state.equipped.badges;
            const on = slot[bot.id] === id;
            return (
              <button
                key={bot.id}
                type="button"
                className="gallery-chip season-bot-chip"
                aria-pressed={on}
                disabled={busy}
                onClick={() => void onWear({ kind, botId: bot.id, item: on ? null : id })}
              >
                <span className="season-bot-dot" data-color={bot.color} aria-hidden="true" />
                <bdi>{bot.name}</bdi>
              </button>
            );
          })}
        </span>
      )}
    </li>
  );
}
