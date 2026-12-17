import type { MessageKey } from '../i18n';
import type { RewardKind, SeasonChallengeId, SeasonRewardId, TrophyId, TrophySet, TrophyStateView, TrophyView } from '../bridge';

/** The constellations' art grid, in art pixels. Drawn at a whole scale (BRAND.md §4). */
export const SKY_W = 96;
export const SKY_H = 44;

type Spot = readonly [number, number];

/**
 * Where each star sits in its constellation, in the order the line joins them. The platinum is
 * always last: the star the line leads to, which lights the whole figure.
 */
export const LAYOUT: Readonly<Record<TrophySet, ReadonlyArray<readonly [TrophyId, Spot]>>> = {
  // A caravan's track across the dunes, rising to the guiding star.
  caravan: [
    ['caravan_first_job', [10, 34]],
    ['caravan_under_budget_10', [30, 27]],
    ['caravan_model_team', [50, 32]],
    ['caravan_two_accounts', [68, 20]],
    ['caravan_platinum', [86, 9]],
  ],
  // The Pleiades: a tight cluster that marked the seasons, its brightest star apart.
  pleiades: [
    ['pleiades_first_on_time', [22, 30]],
    ['pleiades_on_time_25', [38, 15]],
    ['pleiades_clean_month', [55, 28]],
    ['pleiades_platinum', [78, 14]],
  ],
  // A loom's zigzag: the shuttle going back and forth.
  loom: [
    ['loom_first_skill', [12, 12]],
    ['loom_record_replay', [34, 32]],
    ['loom_skills_used_50', [58, 12]],
    ['loom_platinum', [82, 31]],
  ],
  // The well: a rope going down, and its water catching the light.
  well: [
    ['well_cache_100k', [16, 8]],
    ['well_cache_1m', [32, 20]],
    ['well_cache_10m', [48, 32]],
    ['well_platinum', [76, 24]],
  ],
};

export const SET_NAME: Readonly<Record<TrophySet, MessageKey>> = {
  caravan: 'trophySetCaravan',
  pleiades: 'trophySetPleiades',
  loom: 'trophySetLoom',
  well: 'trophySetWell',
};
export const SET_LINE: Readonly<Record<TrophySet, MessageKey>> = {
  caravan: 'trophySetCaravanLine',
  pleiades: 'trophySetPleiadesLine',
  loom: 'trophySetLoomLine',
  well: 'trophySetWellLine',
};

export const TROPHY_NAME: Readonly<Record<TrophyId, MessageKey>> = {
  caravan_first_job: 'trophyCaravanFirstJob',
  caravan_under_budget_10: 'trophyCaravanUnderBudget',
  caravan_model_team: 'trophyCaravanModelTeam',
  caravan_two_accounts: 'trophyCaravanTwoAccounts',
  caravan_platinum: 'trophyCaravanPlatinum',
  pleiades_first_on_time: 'trophyPleiadesFirstOnTime',
  pleiades_on_time_25: 'trophyPleiadesOnTime25',
  pleiades_clean_month: 'trophyPleiadesCleanMonth',
  pleiades_platinum: 'trophyPleiadesPlatinum',
  loom_first_skill: 'trophyLoomFirstSkill',
  loom_record_replay: 'trophyLoomRecordReplay',
  loom_skills_used_50: 'trophyLoomSkillsUsed50',
  loom_platinum: 'trophyLoomPlatinum',
  well_cache_100k: 'trophyWellCache100k',
  well_cache_1m: 'trophyWellCache1m',
  well_cache_10m: 'trophyWellCache10m',
  well_platinum: 'trophyWellPlatinum',
};

/** What a trophy takes, in one line, shown until it is earned. */
export const TROPHY_HOW: Readonly<Record<TrophyId, MessageKey>> = {
  caravan_first_job: 'trophyHowCaravanFirstJob',
  caravan_under_budget_10: 'trophyHowCaravanUnderBudget',
  caravan_model_team: 'trophyHowCaravanModelTeam',
  caravan_two_accounts: 'trophyHowCaravanTwoAccounts',
  caravan_platinum: 'trophyHowPlatinum',
  pleiades_first_on_time: 'trophyHowPleiadesFirstOnTime',
  pleiades_on_time_25: 'trophyHowPleiadesOnTime25',
  pleiades_clean_month: 'trophyHowPleiadesCleanMonth',
  pleiades_platinum: 'trophyHowPlatinum',
  loom_first_skill: 'trophyHowLoomFirstSkill',
  loom_record_replay: 'trophyHowLoomRecordReplay',
  loom_skills_used_50: 'trophyHowLoomSkillsUsed50',
  loom_platinum: 'trophyHowPlatinum',
  well_cache_100k: 'trophyHowWellCache100k',
  well_cache_1m: 'trophyHowWellCache1m',
  well_cache_10m: 'trophyHowWellCache10m',
  well_platinum: 'trophyHowPlatinum',
};

export const TIER_NAME: Readonly<Record<TrophyView['tier'], MessageKey>> = {
  bronze: 'trophyTierBronze',
  silver: 'trophyTierSilver',
  gold: 'trophyTierGold',
  platinum: 'trophyTierPlatinum',
};

export const CHALLENGE_NAME: Readonly<Record<SeasonChallengeId, MessageKey>> = {
  job_done: 'challengeJobDone',
  job_arabic: 'challengeJobArabic',
  jobs_done_5: 'challengeJobsDone5',
  job_under_budget: 'challengeJobUnderBudget',
  job_steps_20: 'challengeJobSteps20',
  skill_record_replay: 'challengeSkillRecordReplay',
  skill_kept: 'challengeSkillKept',
  skills_used_10: 'challengeSkillsUsed10',
  memory_kept: 'challengeMemoryKept',
  routine_made: 'challengeRoutineMade',
  routines_on_time_5: 'challengeRoutinesOnTime5',
  routine_event: 'challengeRoutineEvent',
  routine_skill: 'challengeRoutineSkill',
  room_two_models: 'challengeRoomTwoModels',
  handoff: 'challengeHandoff',
  delegate_done: 'challengeDelegateDone',
  cache_100k: 'challengeCache100k',
  two_engines: 'challengeTwoEngines',
  three_bots: 'challengeThreeBots',
  meeting_notes: 'challengeMeetingNotes',
  approvals_10: 'challengeApprovals10',
  app_connected: 'challengeAppConnected',
};

export const REWARD_NAME: Readonly<Record<SeasonRewardId, MessageKey>> = {
  badge_comet: 'rewardBadgeComet',
  skin_dunes: 'rewardSkinDunes',
  theme_dawn: 'rewardThemeDawn',
  badge_palm: 'rewardBadgePalm',
  skin_sadu: 'rewardSkinSadu',
  theme_oasis: 'rewardThemeOasis',
  badge_lantern: 'rewardBadgeLantern',
  skin_moons: 'rewardSkinMoons',
  theme_rose: 'rewardThemeRose',
  badge_falcon: 'rewardBadgeFalcon',
};

export const REWARD_KIND_NAME: Readonly<Record<RewardKind, MessageKey>> = {
  badge: 'rewardKindBadge',
  skin: 'rewardKindSkin',
  theme: 'rewardKindTheme',
};

/** Season names cycle through the stars the Peninsula's travellers steered by. */
const SEASON_NAMES: readonly MessageKey[] = ['seasonNameSuhail', 'seasonNameThurayya', 'seasonNameJawza', 'seasonNameNasr'];
export const seasonName = (n: number): MessageKey => SEASON_NAMES[(Math.max(1, n) - 1) % SEASON_NAMES.length] as MessageKey;

/** Trophies lit but not yet seen: each gets its one star-burst. */
export const unseenLit = (state: TrophyStateView | null): TrophyView[] => (state ? state.trophies.filter((t) => t.earnedAt !== null && !t.seen) : []);

/** Whether the platinum of a set is lit: then the whole constellation lights. */
export const setLit = (state: TrophyStateView, set: TrophySet): boolean =>
  state.trophies.some((t) => t.set === set && t.tier === 'platinum' && t.earnedAt !== null);
