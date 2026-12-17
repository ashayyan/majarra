import { z } from 'zod';

/**
 * Trophies and the season pass (owner, 2026-12-17).
 *
 * Trophies are stars in four constellations. Each star is earned by a real result the app
 * already keeps a record of (a job finished, a routine that ran on time, a skill the person
 * kept, tokens a cache saved), never by spending. A constellation's platinum lights when every
 * other star in it is lit. Once earned, a trophy stays, even if the records behind it go.
 *
 * The season pass is an 8-week season with a free track of challenges. Points from finished
 * challenges fill the track; its rewards are cosmetic only (pixel planet skins, galaxy themes,
 * bot badges) and stay after the season ends. Nothing is bought, nothing is random, no streak
 * is counted against the person and no countdown is shown. Everything stays on this PC: there is
 * no leaderboard and nothing is sent anywhere.
 */

export const TROPHY_TIERS = ['bronze', 'silver', 'gold', 'platinum'] as const;
export type TrophyTier = (typeof TROPHY_TIERS)[number];

/** The four constellations, each named for a sky the Peninsula's night travellers knew. */
export const TROPHY_SETS = ['caravan', 'pleiades', 'loom', 'well'] as const;
export type TrophySet = (typeof TROPHY_SETS)[number];

export const TROPHY_IDS = [
  // The Caravan: jobs that reach their end.
  'caravan_first_job',
  'caravan_under_budget_10',
  'caravan_model_team',
  'caravan_two_accounts',
  'caravan_platinum',
  // The Pleiades: routines that keep their time.
  'pleiades_first_on_time',
  'pleiades_on_time_25',
  'pleiades_clean_month',
  'pleiades_platinum',
  // The Loom: skills the bots learn and use.
  'loom_first_skill',
  'loom_record_replay',
  'loom_skills_used_50',
  'loom_platinum',
  // The Well: tokens a cache saved.
  'well_cache_100k',
  'well_cache_1m',
  'well_cache_10m',
  'well_platinum',
] as const;
export type TrophyId = (typeof TROPHY_IDS)[number];

/** Season challenges; every one is checked against records kept on this PC. */
export const SEASON_CHALLENGE_IDS = [
  'job_done',
  'job_arabic',
  'jobs_done_5',
  'job_under_budget',
  'job_steps_20',
  'skill_record_replay',
  'skill_kept',
  'skills_used_10',
  'memory_kept',
  'routine_made',
  'routines_on_time_5',
  'routine_event',
  'routine_skill',
  'room_two_models',
  'handoff',
  'delegate_done',
  'cache_100k',
  'two_engines',
  'three_bots',
  'meeting_notes',
  'approvals_10',
  'app_connected',
] as const;
export type SeasonChallengeId = (typeof SEASON_CHALLENGE_IDS)[number];

/** Cosmetic rewards. Kinds: a badge beside a bot's planet, a planet skin, a galaxy theme. */
export const SEASON_REWARD_IDS = [
  'badge_comet',
  'skin_dunes',
  'theme_dawn',
  'badge_palm',
  'skin_sadu',
  'theme_oasis',
  'badge_lantern',
  'skin_moons',
  'theme_rose',
  'badge_falcon',
] as const;
export type SeasonRewardId = (typeof SEASON_REWARD_IDS)[number];

export type RewardKind = 'badge' | 'skin' | 'theme';
export const rewardKind = (id: SeasonRewardId): RewardKind =>
  id.startsWith('badge_') ? 'badge' : id.startsWith('skin_') ? 'skin' : 'theme';

/** A season lasts 8 weeks; season 1 starts on Monday 14 December 2026 (UTC). */
export const SEASON_DAYS = 56;
export const SEASON_EPOCH = '2026-12-14T00:00:00.000Z';

/**
 * Partner rewards: RESERVED AND EMPTY. Later, an AI company may offer something (a credit, a
 * trial) as a reward. Such an offer would be shown as the partner's own, the person would opt in
 * to each one, and nothing about the person or their work would be shared with the partner
 * (docs/PLAN.md, "Partner rewards"). No code fills this today and the app shows no partner offer.
 */
export const partnerRewardSchema = z.strictObject({
  id: z.uuid(),
  /** The partner's own name, shown as theirs. */
  partner: z.string().min(1).max(60),
  title: z.string().min(1).max(120),
  /** Only ever true after the person's own opt-in. */
  optedIn: z.boolean(),
});
export type PartnerReward = z.infer<typeof partnerRewardSchema>;

const progressSchema = z.strictObject({ done: z.number().int().min(0), goal: z.number().int().min(1) });
export type TrophyProgress = z.infer<typeof progressSchema>;

export const trophyViewSchema = z.strictObject({
  id: z.enum(TROPHY_IDS),
  set: z.enum(TROPHY_SETS),
  tier: z.enum(TROPHY_TIERS),
  earnedAt: z.iso.datetime().nullable(),
  /** False until the person has seen it lit (the star-burst shows once). */
  seen: z.boolean(),
  /** For a count (10 jobs under budget): how far along. A month-long one shows none. */
  progress: progressSchema.optional(),
});
export type TrophyView = z.infer<typeof trophyViewSchema>;

export const seasonChallengeViewSchema = z.strictObject({
  id: z.enum(SEASON_CHALLENGE_IDS),
  points: z.number().int().min(1),
  doneAt: z.iso.datetime().nullable(),
  progress: progressSchema,
});
export type SeasonChallengeView = z.infer<typeof seasonChallengeViewSchema>;

export const seasonStepSchema = z.strictObject({ points: z.number().int().min(1), reward: z.enum(SEASON_REWARD_IDS) });
export type SeasonStep = z.infer<typeof seasonStepSchema>;

const botId = z.uuid();
export const equippedSchema = z.strictObject({
  theme: z.enum(SEASON_REWARD_IDS).nullable(),
  skins: z.record(botId, z.enum(SEASON_REWARD_IDS)),
  badges: z.record(botId, z.enum(SEASON_REWARD_IDS)),
});
export type Equipped = z.infer<typeof equippedSchema>;

export const seasonViewSchema = z.strictObject({
  number: z.number().int().min(1),
  /** First and last day, YYYY-MM-DD. Shown as dates, never as a countdown. */
  startsOn: z.iso.date(),
  endsOn: z.iso.date(),
  points: z.number().int().min(0),
  challenges: z.array(seasonChallengeViewSchema).max(SEASON_CHALLENGE_IDS.length),
  track: z.array(seasonStepSchema).max(SEASON_REWARD_IDS.length),
});
export type SeasonView = z.infer<typeof seasonViewSchema>;

export const trophyStateSchema = z.strictObject({
  trophies: z.array(trophyViewSchema).max(TROPHY_IDS.length),
  season: seasonViewSchema,
  /** Every reward ever earned, from any season. */
  owned: z.array(z.enum(SEASON_REWARD_IDS)).max(SEASON_REWARD_IDS.length),
  equipped: equippedSchema,
  /** Reserved for later partner offers; always empty today. */
  partnerRewards: z.array(partnerRewardSchema).max(0),
});
export type TrophyState = z.infer<typeof trophyStateSchema>;

export const trophyRequestSchemas = {
  // Checks the records, lights any newly earned trophy and challenge, and returns it all.
  'trophies.get': z.strictObject({}),
  // The star-burst was shown: these trophies are seen.
  'trophies.seen': z.strictObject({ ids: z.array(z.enum(TROPHY_IDS)).min(1).max(TROPHY_IDS.length) }),
  // Wear an owned reward (or take it off with null): a theme for the galaxy, a skin or a badge for one bot.
  'trophies.equip': z.discriminatedUnion('kind', [
    z.strictObject({ kind: z.literal('theme'), item: z.enum(SEASON_REWARD_IDS).nullable() }),
    z.strictObject({ kind: z.literal('skin'), botId, item: z.enum(SEASON_REWARD_IDS).nullable() }),
    z.strictObject({ kind: z.literal('badge'), botId, item: z.enum(SEASON_REWARD_IDS).nullable() }),
  ]),
} as const;

export const trophyResponseSchemas = {
  'trophies.get': trophyStateSchema,
  'trophies.seen': z.strictObject({ seen: z.number().int().min(0) }),
  'trophies.equip': z.strictObject({ equipped: equippedSchema }),
} as const;

export type TrophyChannel = keyof typeof trophyRequestSchemas;
export type TrophiesSeenResponse = z.output<(typeof trophyResponseSchemas)['trophies.seen']>;
export type TrophiesEquipResponse = z.output<(typeof trophyResponseSchemas)['trophies.equip']>;
export type TrophyEquipRequest = z.input<(typeof trophyRequestSchemas)['trophies.equip']>;
