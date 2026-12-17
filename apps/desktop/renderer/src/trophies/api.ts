/**
 * Trophies and the season pass (2026-12-17) over the bridge. Checked and never throws, like the
 * other screens' calls: a reply that does not fit reads as BAD_RESPONSE.
 */
import {
  SEASON_CHALLENGE_IDS,
  SEASON_REWARD_IDS,
  TROPHY_IDS,
  TROPHY_SETS,
  type EquippedView,
  type MajarraBridge,
  type SeasonChallengeView,
  type SeasonRewardId,
  type SeasonView,
  type TrophyId,
  type TrophyProgressView,
  type TrophyStateView,
  type TrophyTier,
  type TrophyView,
} from '../bridge';

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const isCount = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v) && v >= 0;
const isTime = (v: unknown): v is string => typeof v === 'string' && Number.isFinite(Date.parse(v));
const isDay = (v: unknown): v is string => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v);
const oneOf = <T extends string>(list: readonly T[], v: unknown): v is T => typeof v === 'string' && (list as readonly string[]).includes(v);
const TIERS: readonly TrophyTier[] = ['bronze', 'silver', 'gold', 'platinum'];
const isReward = (v: unknown): v is SeasonRewardId => oneOf(SEASON_REWARD_IDS, v);

function readProgress(v: unknown): TrophyProgressView | null {
  if (!isRecord(v) || !isCount(v.done) || !isCount(v.goal) || v.goal < 1) return null;
  return { done: Math.min(v.done, v.goal), goal: v.goal };
}

function readTrophy(v: unknown): TrophyView | null {
  if (!isRecord(v) || !oneOf(TROPHY_IDS, v.id) || !oneOf(TROPHY_SETS, v.set) || !oneOf(TIERS, v.tier)) return null;
  if (!(v.earnedAt === null || isTime(v.earnedAt)) || typeof v.seen !== 'boolean') return null;
  const progress = v.progress === undefined ? undefined : readProgress(v.progress);
  if (progress === null) return null;
  return { id: v.id, set: v.set, tier: v.tier, earnedAt: v.earnedAt, seen: v.seen, ...(progress && { progress }) };
}

function readChallenge(v: unknown): SeasonChallengeView | null {
  if (!isRecord(v) || !oneOf(SEASON_CHALLENGE_IDS, v.id) || !isCount(v.points) || !(v.doneAt === null || isTime(v.doneAt))) return null;
  const progress = readProgress(v.progress);
  return progress ? { id: v.id, points: v.points, doneAt: v.doneAt, progress } : null;
}

function readSeason(v: unknown): SeasonView | null {
  if (!isRecord(v) || !isCount(v.number) || !isDay(v.startsOn) || !isDay(v.endsOn) || !isCount(v.points)) return null;
  if (!Array.isArray(v.challenges) || !Array.isArray(v.track)) return null;
  const challenges = v.challenges.map(readChallenge);
  const track = v.track.map((s: unknown) => (isRecord(s) && isCount(s.points) && isReward(s.reward) ? { points: s.points, reward: s.reward } : null));
  if (challenges.some((c) => c === null) || track.some((s) => s === null)) return null;
  return {
    number: v.number,
    startsOn: v.startsOn,
    endsOn: v.endsOn,
    points: v.points,
    challenges: challenges as SeasonChallengeView[],
    track: track as SeasonView['track'],
  };
}

function readSlots(v: unknown): Record<string, SeasonRewardId> | null {
  if (!isRecord(v)) return null;
  const out: Record<string, SeasonRewardId> = {};
  for (const [k, item] of Object.entries(v)) {
    if (!isReward(item)) return null;
    out[k] = item;
  }
  return out;
}

export function readEquipped(v: unknown): EquippedView | null {
  if (!isRecord(v) || !(v.theme === null || isReward(v.theme))) return null;
  const skins = readSlots(v.skins);
  const badges = readSlots(v.badges);
  return skins && badges ? { theme: v.theme, skins, badges } : null;
}

export function readTrophyState(v: unknown): TrophyStateView | null {
  if (!isRecord(v) || !Array.isArray(v.trophies) || !Array.isArray(v.owned)) return null;
  const trophies = v.trophies.map(readTrophy);
  const season = readSeason(v.season);
  const equipped = readEquipped(v.equipped);
  if (trophies.some((t) => t === null) || !season || !equipped || !v.owned.every(isReward)) return null;
  return { trophies: trophies as TrophyView[], season, owned: v.owned, equipped };
}

type Channel = 'trophies.get' | 'trophies.seen' | 'trophies.equip';
type Answer = { ok: true; data: unknown } | { ok: false; code: string };
export type Failed = { ok: false; code: string };
const bad: Failed = { ok: false, code: 'BAD_RESPONSE' };

async function call(bridge: MajarraBridge, channel: Channel, payload: Record<string, unknown>): Promise<Answer> {
  if (!bridge.channels.includes(channel)) return { ok: false, code: 'NOT_IMPLEMENTED' };
  let reply: unknown;
  try {
    reply = await bridge.invoke(channel, payload as never);
  } catch {
    return { ok: false, code: 'UNAVAILABLE' };
  }
  if (!isRecord(reply) || typeof reply.ok !== 'boolean') return bad;
  if (!reply.ok) return { ok: false, code: isRecord(reply.error) && typeof reply.error.code === 'string' ? reply.error.code : 'BAD_RESPONSE' };
  return { ok: true, data: reply.data };
}

export async function getTrophies(bridge: MajarraBridge): Promise<{ ok: true; state: TrophyStateView } | Failed> {
  const answer = await call(bridge, 'trophies.get', {});
  if (!answer.ok) return answer;
  const state = readTrophyState(answer.data);
  return state ? { ok: true, state } : bad;
}

export async function markTrophiesSeen(bridge: MajarraBridge, ids: readonly TrophyId[]): Promise<{ ok: true } | Failed> {
  if (ids.length === 0) return { ok: true };
  const answer = await call(bridge, 'trophies.seen', { ids: [...new Set(ids)] });
  if (!answer.ok) return answer;
  return isRecord(answer.data) && isCount(answer.data.seen) ? { ok: true } : bad;
}

export type EquipRequest = { kind: 'theme'; item: SeasonRewardId | null } | { kind: 'skin' | 'badge'; botId: string; item: SeasonRewardId | null };

export async function equipReward(bridge: MajarraBridge, request: EquipRequest): Promise<{ ok: true; equipped: EquippedView } | Failed> {
  const answer = await call(bridge, 'trophies.equip', request);
  if (!answer.ok) return answer;
  const equipped = isRecord(answer.data) ? readEquipped(answer.data.equipped) : null;
  return equipped ? { ok: true, equipped } : bad;
}
