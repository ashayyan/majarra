import { useState } from 'react';
import { rewardKind, type SeasonRewardId, type TrophyStateView } from '../bridge';
import { fillTemplate, type BotView } from '../galaxy/model';
import { useT } from '../i18n';
import { PlanetDot } from '../planets/PlanetDot';
import { formatCount } from '../usage/format';
import { CHALLENGE_NAME, formatDay, REWARD_KIND_NAME, REWARD_NAME, seasonName } from './model';
import { RewardArt } from './RewardArt';
import { TrophyProgress } from './TrophyProgress';
import type { Trophies } from './useTrophies';

type EquipRequest = Parameters<Trophies['equip']>[0];

/** The season: its points, every reward in one list (worn from its own row), and the challenges that give points. */
export function SeasonPanel({ state, bots, equip }: { state: TrophyStateView; bots: readonly BotView[]; equip: Trophies['equip'] }) {
  const t = useT();
  const { season } = state;
  const last = season.track.at(-1)?.points ?? 1;
  const next = season.track.find((s) => !state.owned.includes(s.reward) && s.points > season.points);
  const [note, setNote] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const open = season.challenges.filter((c) => c.doneAt === null);
  const done = season.challenges.filter((c) => c.doneAt !== null);

  const wear = async (request: EquipRequest) => {
    if (busy) return;
    setBusy(true);
    setNote(null);
    const ok = await equip(request);
    setBusy(false);
    setNote(ok ? t('rewardWorn') : t('rewardWearFailed'));
  };

  // A reward still worn from an earlier season is not on this track: it comes first.
  const rewards = [
    ...state.owned.filter((id) => !season.track.some((s) => s.reward === id)).map((reward) => ({ reward, points: 0 })),
    ...season.track,
  ];
  const points = fillTemplate(t('seasonPointsLabel'), { n: formatCount(season.points) });

  return (
    <div className="season-panel">
      <section className="view-part season-head" aria-labelledby="season-name">
        <h3 id="season-name">{fillTemplate(t('seasonHeading'), { n: formatCount(season.number), name: t(seasonName(season.number)) })}</h3>
        <p className="season-dates">
          <span>{fillTemplate(t('seasonDates'), { from: formatDay(season.startsOn), to: formatDay(season.endsOn) })}</span>. {t('seasonPromise')}
        </p>
        <p className="season-points">
          <strong>{points}</strong>
          {next && (
            <span>{fillTemplate(t('seasonNext'), { name: t(REWARD_NAME[next.reward]), n: formatCount(next.points) })}</span>
          )}
        </p>
        <span
          className="bar"
          role="progressbar"
          aria-label={t('seasonTrack')}
          aria-valuemin={0}
          aria-valuemax={last}
          aria-valuenow={Math.min(season.points, last)}
          aria-valuetext={points}
          style={{ ['--used' as string]: String(Math.min(1, season.points / last)) }}
        />
      </section>

      <section className="view-part" aria-labelledby="season-rewards">
        <div className="season-part-head">
          <h3 id="season-rewards">{t('seasonRewards')}</h3>
          <p role="status">{note}</p>
        </div>
        <ul className="season-rewards">
          {rewards.map((step) => (
            <Reward
              key={step.reward}
              id={step.reward}
              points={step.points}
              owned={state.owned.includes(step.reward)}
              equipped={state.equipped}
              bots={bots}
              busy={busy}
              onWear={wear}
            />
          ))}
        </ul>
      </section>

      <section className="view-part" aria-labelledby="season-challenges">
        <h3 id="season-challenges">
          {fillTemplate(t('seasonChallenges'), { done: formatCount(done.length), total: formatCount(season.challenges.length) })}
        </h3>
        <ul className="season-challenges">
          {[...open, ...done].map((c) => (
            <li key={c.id} className="season-challenge" data-done={c.doneAt !== null || undefined}>
              <span className="season-challenge-name">{t(CHALLENGE_NAME[c.id])}</span>
              <span className="season-challenge-state">
                {c.doneAt !== null
                  ? fillTemplate(t('seasonChallengeDone'), { day: formatDay(c.doneAt) })
                  : c.progress.goal > 1 && <TrophyProgress done={c.progress.done} goal={c.progress.goal} label={t(CHALLENGE_NAME[c.id])} />}
              </span>
              <span className="season-challenge-points">{fillTemplate(t('seasonChallengePoints'), { n: formatCount(c.points) })}</span>
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}

function Reward({
  id,
  points,
  owned,
  equipped,
  bots,
  busy,
  onWear,
}: {
  id: SeasonRewardId;
  points: number;
  owned: boolean;
  equipped: TrophyStateView['equipped'];
  bots: readonly BotView[];
  busy: boolean;
  onWear: (request: EquipRequest) => Promise<void>;
}) {
  const t = useT();
  const kind = rewardKind(id);
  const name = t(REWARD_NAME[id]);
  const themeOn = equipped.theme === id;
  return (
    <li className="season-reward" data-owned={owned || undefined} data-kind={kind}>
      <span className="season-reward-art">
        <RewardArt id={id} />
      </span>
      <span className="season-reward-words">
        <span className="season-reward-name">{name}</span>
        <span className="season-reward-kind">{t(REWARD_KIND_NAME[kind])}</span>
      </span>
      <span className="season-reward-end">{owned ? t('seasonStepOwned') : fillTemplate(t('seasonStepAt'), { n: formatCount(points) })}</span>
      {owned && (
        <span className="season-reward-wear">
          {kind === 'theme' ? (
            <button
              type="button"
              className="chip"
              aria-pressed={themeOn}
              aria-disabled={busy}
              onClick={() => void onWear({ kind: 'theme', item: themeOn ? null : id })}
            >
              {themeOn ? t('rewardThemeInUse') : t('rewardUseTheme')}
            </button>
          ) : bots.length === 0 ? (
            t('rewardNoBots')
          ) : (
            <span className="chip-row" role="group" aria-label={fillTemplate(t('rewardWearOn'), { name })}>
              {bots.map((bot) => {
                const on = (kind === 'skin' ? equipped.skins : equipped.badges)[bot.id] === id;
                return (
                  <button
                    key={bot.id}
                    type="button"
                    className="chip"
                    aria-pressed={on}
                    aria-disabled={busy}
                    onClick={() => void onWear({ kind, botId: bot.id, item: on ? null : id })}
                  >
                    <PlanetDot color={bot.color} />
                    <bdi>{bot.name}</bdi>
                  </button>
                );
              })}
            </span>
          )}
        </span>
      )}
    </li>
  );
}
