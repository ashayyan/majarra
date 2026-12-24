/**
 * Model teams in the renderer: the shapes main sends (same as model-team.ts in @majarra/shared,
 * which the renderer does not depend on), the editor's draft and its checks, and the words an
 * estimate reads as. Never throws on what main sends: anything off is dropped.
 */
import { BOT_ENGINE_CHOICES, type BotEngineChoice } from '../bridge';
import { capsRole } from '../bots/draft';
import { formatCost } from '../chat/replyMeta';
import { clockTime } from '../i18n/clock';

export const TEAM_ROLE_KINDS = Object.freeze(['planner', 'builder', 'reviewer', 'researcher', 'custom'] as const);
export type TeamRoleKind = (typeof TEAM_ROLE_KINDS)[number];
export const TEAM_EFFORTS = Object.freeze(['low', 'medium', 'high', 'max'] as const);
export type TeamEffort = (typeof TEAM_EFFORTS)[number];

/** Same limits as @majarra/shared model-team.ts. */
export const TEAM_ROLES_MIN = 2;
export const TEAM_ROLES_MAX = 5;
export const TEAM_NAME_MAX = 60;
export const TEAM_ROLE_LABEL_MAX = 40;
export const TEAM_CAP_MAX_USD = 100;
export const TEAM_GOAL_MAX = 4_000;
export const TEAM_PACK_TEXT_MAX = 20_000;
const MODEL_MAX = 100;

/** The levels each engine's own effort setting offers (ENGINE_EFFORT in shared); none: hidden. */
const ENGINE_EFFORTS: Readonly<Partial<Record<BotEngineChoice, readonly TeamEffort[]>>> = {
  claude: TEAM_EFFORTS,
  codex: TEAM_EFFORTS,
  openai: ['low', 'medium', 'high'],
  gemini: ['low', 'medium', 'high'],
  xai: ['low', 'medium', 'high'],
};

export function effortLevels(engine: string): readonly TeamEffort[] {
  return ENGINE_EFFORTS[engine as BotEngineChoice] ?? [];
}

export interface TeamRoleView {
  kind: TeamRoleKind;
  label: string;
  engine: BotEngineChoice;
  model: string | null;
  effort: TeamEffort | null;
  capUsd: number | null;
}

export interface ModelTeamView {
  id: string;
  name: string;
  botId: string;
  roles: TeamRoleView[];
  updatedAt: string;
}

export interface RoleEstimateView {
  runs: number;
  plan: boolean;
  lowUsd: number | null;
  highUsd: number | null;
  listLowUsd: number | null;
  listHighUsd: number | null;
  seconds: number | null;
}

export interface TeamEstimateView {
  roles: RoleEstimateView[];
  lowUsd: number;
  highUsd: number;
  listLowUsd: number;
  listHighUsd: number;
  seconds: number;
  unknownRoles: number;
}

export type TeamRunStatus = 'running' | 'done' | 'error' | 'cancelled' | 'budget' | 'cap' | 'sent_back_limit';
export type TeamRoleRunStatus = 'not_started' | 'running' | 'done' | 'error' | 'cancelled' | 'budget' | 'cap';

export interface TeamRoleRunView extends TeamRoleView {
  threadId: string;
  status: TeamRoleRunStatus;
  estimate: RoleEstimateView;
  costUsd: number | null;
  listUsd: number | null;
  seconds: number | null;
  turns: number;
}

export interface TeamRunView {
  id: string;
  status: TeamRunStatus;
  startedAt: string;
  sentBack: number;
  roles: TeamRoleRunView[];
}

/** The editor's draft: the cap and model as typed. */
export interface TeamRoleDraft {
  kind: TeamRoleKind;
  label: string;
  engine: BotEngineChoice;
  model: string;
  effort: TeamEffort | null;
  cap: string;
}

export interface TeamDraft {
  id: string | null;
  name: string;
  botId: string;
  roles: TeamRoleDraft[];
}

/** Plan, build, review on the bot's own engine: a starting point the person changes. */
export function starterDraft(botId: string, engine: BotEngineChoice): TeamDraft {
  const effort = (e: TeamEffort): TeamEffort | null => (effortLevels(engine).includes(e) ? e : null);
  return {
    id: null,
    name: '',
    botId,
    roles: [
      { kind: 'planner', label: '', engine, model: '', effort: effort('high'), cap: '' },
      { kind: 'builder', label: '', engine, model: '', effort: effort('medium'), cap: '' },
      { kind: 'reviewer', label: '', engine, model: '', effort: effort('high'), cap: '' },
    ],
  };
}

export function draftOf(team: ModelTeamView): TeamDraft {
  return {
    id: team.id,
    name: team.name,
    botId: team.botId,
    roles: team.roles.map((r) => ({ kind: r.kind, label: r.label, engine: r.engine, model: r.model ?? '', effort: r.effort, cap: r.capUsd === null ? '' : String(r.capUsd) })),
  };
}

/** A new engine keeps the effort only where that engine has it, and the cap only where a run can cost money. */
export function withEngine(role: TeamRoleDraft, engine: BotEngineChoice): TeamRoleDraft {
  return { ...role, engine, cap: capsRole(engine) ? role.cap : '', effort: role.effort !== null && effortLevels(engine).includes(role.effort) ? role.effort : null };
}

export function parseCap(text: string): number | null | 'bad' {
  const plain = text.trim().replace(',', '.');
  if (plain === '') return null;
  if (!/^\d{1,3}(\.\d{1,2})?$/.test(plain)) return 'bad';
  const n = Number(plain);
  return n > 0 && n <= TEAM_CAP_MAX_USD ? n : 'bad';
}

// eslint-disable-next-line no-control-regex
const CONTROL = /[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/;
const MODEL_ID = /^[A-Za-z0-9][A-Za-z0-9._:\-[\]/]*$/;

export type TeamProblem = 'nameBlank' | 'botMissing' | 'labelBlank' | 'modelInvalid' | 'capInvalid';

export type TeamRoleProblem = Extract<TeamProblem, 'labelBlank' | 'modelInvalid' | 'capInvalid'>;

export function roleProblems(r: TeamRoleDraft): TeamRoleProblem[] {
  const out: TeamRoleProblem[] = [];
  if (r.kind === 'custom' && (r.label.trim() === '' || CONTROL.test(r.label))) out.push('labelBlank');
  const model = r.model.trim();
  if (model !== '' && (model.length > MODEL_MAX || !MODEL_ID.test(model))) out.push('modelInvalid');
  if (parseCap(r.cap) === 'bad') out.push('capInvalid');
  return out;
}

/** Every problem with the draft, each once; nothing is sent while there is one. */
export function teamProblems(draft: TeamDraft): TeamProblem[] {
  const out = new Set<TeamProblem>();
  const name = draft.name.trim();
  if (name === '' || name.length > TEAM_NAME_MAX || CONTROL.test(name)) out.add('nameBlank');
  if (draft.botId === '') out.add('botMissing');
  for (const r of draft.roles) for (const problem of roleProblems(r)) out.add(problem);
  return [...out];
}

/** The roles as main takes them; null while the draft has a problem. */
export function rolesOf(draft: TeamDraft): TeamRoleView[] | null {
  const roles: TeamRoleView[] = [];
  for (const r of draft.roles) {
    const cap = parseCap(r.cap);
    if (cap === 'bad') return null;
    const model = r.model.trim();
    if (model !== '' && !MODEL_ID.test(model)) return null;
    roles.push({
      kind: r.kind,
      label: r.kind === 'custom' ? r.label.trim() : '',
      engine: r.engine,
      model: model === '' ? null : model,
      effort: r.effort !== null && effortLevels(r.engine).includes(r.effort) ? r.effort : null,
      capUsd: cap,
    });
  }
  return roles;
}

/** "$0.40 to $0.90": one figure when both ends are the same. */
export function moneyRange(low: number, high: number): { low: string; high: string; same: boolean } {
  return { low: formatCost(low), high: formatCost(high), same: formatCost(low) === formatCost(high) };
}

const STARTED = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short' });
/** When a run started, on the computer's clock: "17 Jan, 8:00". */
export function startedAtWords(iso: string): string {
  const at = Date.parse(iso);
  return Number.isNaN(at) ? '' : `${STARTED.format(at)}, ${clockTime(at)}`;
}

/** Whole minutes, at least 1, for "about 6 minutes". */
export const minutesOf = (seconds: number): number => Math.max(1, Math.round(seconds / 60));

// ---------- Reading what main sends ----------

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : null);
const str = (v: unknown): string | null => (typeof v === 'string' ? v : null);
const oneOf = <T extends string>(list: readonly T[], v: unknown): T | null => (typeof v === 'string' && (list as readonly string[]).includes(v) ? (v as T) : null);

export function readRole(v: unknown): TeamRoleView | null {
  if (!isRecord(v)) return null;
  const kind = oneOf(TEAM_ROLE_KINDS, v.kind);
  const engine = oneOf(BOT_ENGINE_CHOICES, v.engine);
  const label = str(v.label);
  if (kind === null || engine === null || label === null) return null;
  const effort = v.effort === null ? null : oneOf(TEAM_EFFORTS, v.effort);
  if (effort === null && v.effort !== null) return null;
  const model = v.model === null ? null : str(v.model);
  if (model === null && v.model !== null) return null;
  const capUsd = v.capUsd === null ? null : num(v.capUsd);
  if (capUsd === null && v.capUsd !== null) return null;
  return { kind, label, engine, model, effort, capUsd };
}

export function readTeam(v: unknown): ModelTeamView | null {
  if (!isRecord(v) || !Array.isArray(v.roles)) return null;
  const id = str(v.id);
  const name = str(v.name);
  const botId = str(v.botId);
  const updatedAt = str(v.updatedAt);
  const roles = v.roles.map(readRole);
  if (id === null || name === null || botId === null || updatedAt === null || roles.some((r) => r === null)) return null;
  return { id, name, botId, roles: roles as TeamRoleView[], updatedAt };
}

export function readRoleEstimate(v: unknown): RoleEstimateView | null {
  if (!isRecord(v) || typeof v.plan !== 'boolean') return null;
  const runs = num(v.runs);
  if (runs === null) return null;
  const nullable = (x: unknown): number | null | undefined => (x === null ? null : (num(x) ?? undefined));
  const fields = [v.lowUsd, v.highUsd, v.listLowUsd, v.listHighUsd, v.seconds].map(nullable);
  if (fields.some((f) => f === undefined)) return null;
  const [lowUsd, highUsd, listLowUsd, listHighUsd, seconds] = fields as (number | null)[];
  return { runs, plan: v.plan, lowUsd: lowUsd ?? null, highUsd: highUsd ?? null, listLowUsd: listLowUsd ?? null, listHighUsd: listHighUsd ?? null, seconds: seconds ?? null };
}

export function readEstimate(v: unknown): TeamEstimateView | null {
  if (!isRecord(v) || !Array.isArray(v.roles)) return null;
  const roles = v.roles.map(readRoleEstimate);
  const totals = [v.lowUsd, v.highUsd, v.listLowUsd, v.listHighUsd, v.seconds, v.unknownRoles].map(num);
  if (roles.some((r) => r === null) || totals.some((n) => n === null)) return null;
  const [lowUsd, highUsd, listLowUsd, listHighUsd, seconds, unknownRoles] = totals as number[];
  return { roles: roles as RoleEstimateView[], lowUsd: lowUsd ?? 0, highUsd: highUsd ?? 0, listLowUsd: listLowUsd ?? 0, listHighUsd: listHighUsd ?? 0, seconds: seconds ?? 0, unknownRoles: unknownRoles ?? 0 };
}

const RUN_STATUSES = ['running', 'done', 'error', 'cancelled', 'budget', 'cap', 'sent_back_limit'] as const;
const ROLE_RUN_STATUSES = ['not_started', 'running', 'done', 'error', 'cancelled', 'budget', 'cap'] as const;

export function readRun(v: unknown): TeamRunView | null {
  if (!isRecord(v) || !Array.isArray(v.roles)) return null;
  const id = str(v.id);
  const startedAt = str(v.startedAt);
  const status = oneOf(RUN_STATUSES, v.status);
  const sentBack = num(v.sentBack);
  if (id === null || startedAt === null || status === null || sentBack === null) return null;
  const roles: TeamRoleRunView[] = [];
  for (const r of v.roles) {
    const role = readRole(r);
    if (role === null || !isRecord(r)) return null;
    const estimate = readRoleEstimate(r.estimate);
    const roleStatus = oneOf(ROLE_RUN_STATUSES, r.status);
    const threadId = str(r.threadId);
    const turns = num(r.turns);
    if (estimate === null || roleStatus === null || threadId === null || turns === null) return null;
    roles.push({
      ...role,
      threadId,
      status: roleStatus,
      estimate,
      costUsd: r.costUsd === null ? null : num(r.costUsd),
      listUsd: r.listUsd === null ? null : num(r.listUsd),
      seconds: r.seconds === null ? null : num(r.seconds),
      turns,
    });
  }
  return { id, status, startedAt, sentBack, roles };
}
