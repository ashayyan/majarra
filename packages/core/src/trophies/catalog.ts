import {
  SEASON_DAYS,
  SEASON_EPOCH,
  type SeasonChallengeId,
  type SeasonStep,
  type TrophyId,
  type TrophySet,
  type TrophyTier,
} from '@majarra/shared';
import { EVER, type Evidence, type Window } from './evidence.js';

/** How a trophy or challenge stands: a count toward a goal, or a yes/no (goal 1). */
export interface Reading {
  readonly done: number;
  readonly goal: number;
}

const count = (done: number, goal: number): Reading => ({ done: Math.min(done, goal), goal });
const yes = (ok: boolean): Reading => ({ done: ok ? 1 : 0, goal: 1 });

export interface TrophyDef {
  readonly id: TrophyId;
  readonly set: TrophySet;
  readonly tier: TrophyTier;
  /** Null for a platinum, which lights when the rest of its set is lit. */
  readonly read: ((e: Evidence) => Reading) | null;
  /** Show "4 of 10"; false for a yes/no or a month-long one, which shows no count. */
  readonly counted: boolean;
}

export const TROPHIES: readonly TrophyDef[] = [
  { id: 'caravan_first_job', set: 'caravan', tier: 'bronze', read: (e) => yes(e.jobsDone(EVER) > 0), counted: false },
  { id: 'caravan_under_budget_10', set: 'caravan', tier: 'silver', read: (e) => count(e.jobsUnderBudget(EVER), 10), counted: true },
  { id: 'caravan_model_team', set: 'caravan', tier: 'silver', read: (e) => yes(e.modelTeams(EVER) > 0), counted: false },
  { id: 'caravan_two_accounts', set: 'caravan', tier: 'gold', read: (e) => yes(e.jobsAcrossAccounts(EVER) > 0), counted: false },
  { id: 'caravan_platinum', set: 'caravan', tier: 'platinum', read: null, counted: false },
  { id: 'pleiades_first_on_time', set: 'pleiades', tier: 'bronze', read: (e) => yes(e.routinesOnTime(EVER) > 0), counted: false },
  { id: 'pleiades_on_time_25', set: 'pleiades', tier: 'silver', read: (e) => count(e.routinesOnTime(EVER), 25), counted: true },
  { id: 'pleiades_clean_month', set: 'pleiades', tier: 'gold', read: (e) => yes(e.cleanRoutineMonth()), counted: false },
  { id: 'pleiades_platinum', set: 'pleiades', tier: 'platinum', read: null, counted: false },
  { id: 'loom_first_skill', set: 'loom', tier: 'bronze', read: (e) => yes(e.skillsKept(EVER) > 0), counted: false },
  { id: 'loom_record_replay', set: 'loom', tier: 'silver', read: (e) => yes(e.recordedAndReplayed(EVER)), counted: false },
  { id: 'loom_skills_used_50', set: 'loom', tier: 'gold', read: (e) => count(e.skillsUsed(EVER), 50), counted: true },
  { id: 'loom_platinum', set: 'loom', tier: 'platinum', read: null, counted: false },
  { id: 'well_cache_100k', set: 'well', tier: 'bronze', read: (e) => count(e.cacheSaved(EVER), 100_000), counted: true },
  { id: 'well_cache_1m', set: 'well', tier: 'silver', read: (e) => count(e.cacheSaved(EVER), 1_000_000), counted: true },
  { id: 'well_cache_10m', set: 'well', tier: 'gold', read: (e) => count(e.cacheSaved(EVER), 10_000_000), counted: true },
  { id: 'well_platinum', set: 'well', tier: 'platinum', read: null, counted: false },
];

export interface ChallengeDef {
  readonly id: SeasonChallengeId;
  readonly points: 10 | 20 | 30;
  readonly read: (e: Evidence, w: Window) => Reading;
}

/** The free track's challenges. Each is checked only against what happened in this season. */
export const CHALLENGES: readonly ChallengeDef[] = [
  { id: 'job_done', points: 10, read: (e, w) => count(e.jobsDone(w), 1) },
  { id: 'job_arabic', points: 20, read: (e, w) => count(e.jobsInArabic(w), 1) },
  { id: 'jobs_done_5', points: 30, read: (e, w) => count(e.jobsDone(w), 5) },
  { id: 'job_under_budget', points: 20, read: (e, w) => count(e.jobsUnderBudget(w), 1) },
  { id: 'job_steps_20', points: 20, read: (e, w) => count(e.jobStepsDone(w), 20) },
  { id: 'skill_record_replay', points: 30, read: (e, w) => yes(e.recordedAndReplayed(w)) },
  { id: 'skill_kept', points: 20, read: (e, w) => count(e.skillsKept(w), 1) },
  { id: 'skills_used_10', points: 20, read: (e, w) => count(e.skillsUsed(w), 10) },
  { id: 'memory_kept', points: 10, read: (e, w) => count(e.memoriesKept(w), 1) },
  { id: 'routine_made', points: 10, read: (e, w) => count(e.routinesMade(w), 1) },
  { id: 'routines_on_time_5', points: 20, read: (e, w) => count(e.routinesOnTime(w), 5) },
  { id: 'routine_event', points: 20, read: (e, w) => count(e.routinesOnEvent(w), 1) },
  { id: 'routine_skill', points: 20, read: (e, w) => count(e.routinesOnTime(w, true), 1) },
  { id: 'room_two_models', points: 20, read: (e, w) => count(e.modelTeams(w), 1) },
  { id: 'handoff', points: 20, read: (e, w) => count(e.handoffs(w), 1) },
  { id: 'delegate_done', points: 20, read: (e, w) => count(e.delegatesDone(w), 1) },
  { id: 'cache_100k', points: 20, read: (e, w) => count(e.cacheSaved(w), 100_000) },
  { id: 'two_engines', points: 10, read: (e, w) => count(e.enginesUsed(w), 2) },
  { id: 'three_bots', points: 10, read: (e, w) => count(e.botsTalkedTo(w), 3) },
  { id: 'meeting_notes', points: 10, read: (e, w) => count(e.meetingsKept(w), 1) },
  { id: 'approvals_10', points: 10, read: (e, w) => count(e.approvalsDecided(w), 10) },
  { id: 'app_connected', points: 10, read: (e, w) => count(e.appsConnected(w), 1) },
];

/**
 * The free track: a reward every 30 points, ten in all, so the whole track fills well before
 * every challenge is done and nobody has to do everything. Fixed, never random.
 */
export const TRACK: readonly SeasonStep[] = [
  { points: 30, reward: 'badge_comet' },
  { points: 60, reward: 'skin_dunes' },
  { points: 90, reward: 'theme_dawn' },
  { points: 120, reward: 'badge_palm' },
  { points: 150, reward: 'skin_sadu' },
  { points: 180, reward: 'theme_oasis' },
  { points: 210, reward: 'badge_lantern' },
  { points: 240, reward: 'skin_moons' },
  { points: 270, reward: 'theme_rose' },
  { points: 300, reward: 'badge_falcon' },
];

const DAY_MS = 86_400_000;
const EPOCH = Date.parse(SEASON_EPOCH);

export interface SeasonWindow extends Window {
  readonly number: number;
  /** YYYY-MM-DD of its first and last day. */
  readonly startsOn: string;
  readonly endsOn: string;
}

/** The season `now` falls in: 8-week seasons from season 1's start; before it, season 1. */
export function seasonAt(now: Date): SeasonWindow {
  const index = Math.max(0, Math.floor((now.getTime() - EPOCH) / (SEASON_DAYS * DAY_MS)));
  const start = EPOCH + index * SEASON_DAYS * DAY_MS;
  const end = start + SEASON_DAYS * DAY_MS;
  return {
    number: index + 1,
    from: new Date(start).toISOString(),
    to: new Date(end).toISOString(),
    startsOn: new Date(start).toISOString().slice(0, 10),
    endsOn: new Date(end - DAY_MS).toISOString().slice(0, 10),
  };
}
