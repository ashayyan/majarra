import { SEASON_CHALLENGE_IDS, SEASON_REWARD_IDS, TROPHY_IDS, type SeasonChallengeId, type TrophyId, type TrophySet, type TrophyStateView, type TrophyTier } from '../bridge';

// The dev page's and tests' sample trophies: a few lit (one not yet seen, so its star-burst
// shows once), a season a third of the way along, three rewards owned and two worn.

const LIT: Partial<Record<TrophyId, { at: string; seen: boolean }>> = {
  caravan_first_job: { at: '2026-12-15T09:12:00.000Z', seen: true },
  pleiades_first_on_time: { at: '2026-12-16T06:00:00.000Z', seen: true },
  loom_first_skill: { at: '2026-12-17T08:40:00.000Z', seen: false },
  well_cache_100k: { at: '2026-12-14T11:00:00.000Z', seen: true },
  well_cache_1m: { at: '2026-12-16T18:20:00.000Z', seen: true },
};
const COUNTS: Partial<Record<TrophyId, [number, number]>> = {
  caravan_under_budget_10: [4, 10],
  pleiades_on_time_25: [9, 25],
  loom_skills_used_50: [12, 50],
  well_cache_10m: [2_400_000, 10_000_000],
};
const DONE: Partial<Record<SeasonChallengeId, number>> = {
  job_done: 10,
  job_arabic: 20,
  skill_kept: 20,
  routine_made: 10,
  two_engines: 10,
  three_bots: 10,
  handoff: 20,
};
const POINTS: Record<SeasonChallengeId, number> = {
  job_done: 10,
  job_arabic: 20,
  jobs_done_5: 30,
  job_under_budget: 20,
  job_steps_20: 20,
  skill_record_replay: 30,
  skill_kept: 20,
  skills_used_10: 20,
  memory_kept: 10,
  routine_made: 10,
  routines_on_time_5: 20,
  routine_event: 20,
  routine_skill: 20,
  room_two_models: 20,
  handoff: 20,
  delegate_done: 20,
  cache_100k: 20,
  two_engines: 10,
  three_bots: 10,
  meeting_notes: 10,
  approvals_10: 10,
  app_connected: 10,
};
const GOALS: Partial<Record<SeasonChallengeId, [number, number]>> = {
  jobs_done_5: [2, 5],
  job_steps_20: [11, 20],
  skills_used_10: [3, 10],
  routines_on_time_5: [4, 5],
  cache_100k: [64_000, 100_000],
  approvals_10: [6, 10],
};

const setOf = (id: TrophyId): TrophySet => id.split('_')[0] as TrophySet;
const TIER: Record<TrophyId, TrophyTier> = {
  caravan_first_job: 'bronze',
  caravan_under_budget_10: 'silver',
  caravan_model_team: 'silver',
  caravan_two_accounts: 'gold',
  caravan_platinum: 'platinum',
  pleiades_first_on_time: 'bronze',
  pleiades_on_time_25: 'silver',
  pleiades_clean_month: 'gold',
  pleiades_platinum: 'platinum',
  loom_first_skill: 'bronze',
  loom_record_replay: 'silver',
  loom_skills_used_50: 'gold',
  loom_platinum: 'platinum',
  well_cache_100k: 'bronze',
  well_cache_1m: 'silver',
  well_cache_10m: 'gold',
  well_platinum: 'platinum',
};

export function sampleTrophyState(botIds: readonly string[] = []): TrophyStateView {
  const first = botIds[0];
  return {
    trophies: TROPHY_IDS.map((id) => {
      const lit = LIT[id];
      const count = COUNTS[id];
      const platinum = id.endsWith('_platinum');
      const setSize = TROPHY_IDS.filter((t) => setOf(t) === setOf(id) && !t.endsWith('_platinum'));
      const progress = count
        ? { done: count[0], goal: count[1] }
        : platinum
          ? { done: setSize.filter((t) => LIT[t]).length, goal: setSize.length }
          : undefined;
      return {
        id,
        set: setOf(id),
        tier: TIER[id],
        earnedAt: lit?.at ?? null,
        seen: lit?.seen ?? false,
        ...(progress && !lit && { progress }),
      };
    }),
    season: {
      number: 1,
      startsOn: '2026-12-14',
      endsOn: '2027-02-07',
      points: Object.values(DONE).reduce((a, b) => a + (b ?? 0), 0),
      challenges: SEASON_CHALLENGE_IDS.map((id) => {
        const goal = GOALS[id];
        const done = DONE[id] !== undefined;
        return {
          id,
          points: POINTS[id],
          doneAt: done ? '2026-12-16T12:00:00.000Z' : null,
          progress: done ? { done: goal?.[1] ?? 1, goal: goal?.[1] ?? 1 } : { done: goal?.[0] ?? 0, goal: goal?.[1] ?? 1 },
        };
      }),
      track: SEASON_REWARD_IDS.map((reward, i) => ({ points: 30 * (i + 1), reward })),
    },
    owned: ['badge_comet', 'skin_dunes', 'theme_dawn'],
    equipped: { theme: 'theme_dawn', skins: {}, badges: first ? { [first]: 'badge_comet' } : {} },
  };
}
