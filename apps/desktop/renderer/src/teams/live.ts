/**
 * How a team stands at work, as main sends it (team-live.ts in @majarra/shared). Read field by field:
 * a list that is off in one place is dropped whole, so the panel never shows half of one.
 */
import type { PlanetState } from '../planets/engine';
import type { MessageKey } from '../i18n';
import { TEAM_ROLE_KINDS, TEAM_RUN_STATUSES, type TeamRoleKind, type TeamRunStatus, type TeamStyle } from './model';

export const LIVE_STATES = ['waiting', 'working', 'needs_you', 'asking', 'done', 'sent_back', 'stopped', 'limit', 'failed'] as const;
export type LiveState = (typeof LIVE_STATES)[number];
export interface EngineUsed {
  engine: string;
  model: string | null;
}
export interface LiveRole {
  roleId: string;
  label: string;
  kind: TeamRoleKind;
  stage: number | null;
  threadId: string | null;
  used: EngineUsed;
  planned: EngineUsed;
  state: LiveState;
  startedAt: string | null;
  seconds: number;
}
export interface LiveHelper {
  threadId: string;
  roleId: string | null;
  title: string;
  state: LiveState;
  used: EngineUsed;
}
export interface TeamLiveView {
  teamRunId: string | null;
  threadId: string;
  teamId: string | null;
  teamName: string;
  style: TeamStyle;
  status: TeamRunStatus;
  roles: LiveRole[];
  helpers: LiveHelper[];
  sentBack: number;
  asks: { used: number; max: number };
}

export const LIVE_WORD: Readonly<Record<LiveState, MessageKey>> = {
  waiting: 'teamStateWaiting',
  working: 'botStateThinking',
  needs_you: 'botStateWaiting',
  asking: 'teamStateAsking',
  done: 'teamStatusDone',
  sent_back: 'teamStateSentBack',
  stopped: 'teamStatusCancelled',
  limit: 'botStateLimit',
  failed: 'botStateError',
};
/** How a role's planet turns in each state; grey and still once it can't go on. */
export const LIVE_PLANET: Readonly<Record<LiveState, PlanetState>> = {
  waiting: 'idle',
  working: 'thinking',
  needs_you: 'waiting',
  asking: 'thinking',
  done: 'idle',
  sent_back: 'thinking',
  stopped: 'error',
  limit: 'error',
  failed: 'error',
};
/** The role works now, so it can be steered and stopped. */
export const isAtWork = (state: LiveState): boolean => state === 'working' || state === 'needs_you' || state === 'asking' || state === 'sent_back';

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const isStr = (v: unknown): v is string => typeof v === 'string';
const isStrOrNull = (v: unknown): v is string | null => v === null || isStr(v);
const isCount = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && v >= 0;
const oneOf = <T extends string>(list: readonly T[], v: unknown): v is T => (list as readonly unknown[]).includes(v);

const isUsed = (v: unknown): v is EngineUsed => isRecord(v) && isStr(v.engine) && isStrOrNull(v.model);

function isRole(v: unknown): v is LiveRole {
  if (!isRecord(v)) return false;
  if (!isStr(v.roleId) || !isStr(v.label) || !oneOf(TEAM_ROLE_KINDS, v.kind) || !(v.stage === null || isCount(v.stage))) return false;
  return isStrOrNull(v.threadId) && isUsed(v.used) && isUsed(v.planned) && oneOf(LIVE_STATES, v.state) && isStrOrNull(v.startedAt) && isCount(v.seconds);
}
const isHelper = (v: unknown): v is LiveHelper => isRecord(v) && isStr(v.threadId) && isStrOrNull(v.roleId) && isStr(v.title) && oneOf(LIVE_STATES, v.state) && isUsed(v.used);

export function readLive(v: unknown): TeamLiveView | null {
  if (!isRecord(v) || !Array.isArray(v.roles) || !Array.isArray(v.helpers) || !isRecord(v.asks)) return null;
  const { teamRunId, threadId, teamId, teamName, style, status, roles, helpers, sentBack, asks } = v;
  if (!isStrOrNull(teamRunId) || !isStr(threadId) || !isStrOrNull(teamId) || !isStr(teamName) || (style !== 'work' && style !== 'compare') || !oneOf(TEAM_RUN_STATUSES, status)) return null;
  if (!roles.every(isRole) || !helpers.every(isHelper) || !isCount(sentBack) || !isCount(asks.used) || !isCount(asks.max)) return null;
  return { teamRunId, threadId, teamId, teamName, style, status, roles, helpers, sentBack, asks: { used: asks.used, max: asks.max } };
}
