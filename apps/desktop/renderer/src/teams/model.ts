/**
 * Model teams in the renderer: the shapes main sends (same as model-team.ts in @majarra/shared,
 * which the renderer does not depend on), the editor's draft and its checks, and the words an
 * estimate reads as. Never throws on what main sends: anything off is dropped.
 */
import { BOT_ENGINE_CHOICES, type BotEngineChoice } from '../bridge';
import { capsRole } from '../bots/draft';
import { formatCost } from '../chat/replyMeta';
import type { TeamDraftRole } from '../featureRequests';
import { translate, type MessageKey } from '../i18n';
import { clockTime } from '../i18n/clock';

export const TEAM_ROLE_KINDS = Object.freeze(['planner', 'builder', 'executor', 'reviewer', 'researcher', 'merger', 'sidekick', 'custom'] as const);
export type TeamRoleKind = (typeof TEAM_ROLE_KINDS)[number];
export const KIND_TEXT: Readonly<Record<TeamRoleKind, MessageKey>> = {
  planner: 'teamKindPlanner',
  builder: 'teamKindBuilder',
  executor: 'teamKindExecutor',
  reviewer: 'teamKindReviewer',
  researcher: 'teamKindResearcher',
  merger: 'teamKindMerger',
  sidekick: 'teamKindSidekick',
  custom: 'teamKindCustom',
};
export const TEAM_EFFORTS = Object.freeze(['low', 'medium', 'high', 'max'] as const);
export type TeamEffort = (typeof TEAM_EFFORTS)[number];

/** Same limits as @majarra/shared model-team.ts. */
export const TEAM_NAME_MAX = 60;
export const TEAM_ROLE_LABEL_MAX = 40;
export const TEAM_PART_MAX = 500;
export const TEAM_MINUTES_MAX = 240;
export const TEAM_BACKUPS_MAX = 2;
export const TEAM_ASKS_MAX = 30;
export const TEAM_CAP_MAX_USD = 100;
export const TEAM_GOAL_MAX = 4_000;
export const TEAM_PACK_TEXT_MAX = 40_000;
export const TEAM_ASKS_DEFAULT = 10;
export const REVIEW_DEFAULT = Object.freeze({ sendBacks: 2 });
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

export type TeamRoleView = TeamDraftRole;
export type TeamStyle = 'work' | 'compare';

export interface ModelTeamView {
  id: string;
  name: string;
  botId: string;
  style: TeamStyle;
  quick: boolean;
  asks: number;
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

export const TEAM_RUN_STATUSES = ['running', 'done', 'error', 'cancelled', 'budget', 'cap', 'sent_back_limit', 'interrupted', 'refused'] as const;
export type TeamRunStatus = (typeof TEAM_RUN_STATUSES)[number];
export type TeamRoleRunStatus = 'not_started' | 'running' | 'done' | 'error' | 'cancelled' | 'budget' | 'cap' | 'interrupted';

export interface TeamRoleRunView extends Pick<TeamRoleView, 'kind' | 'label' | 'engine' | 'model' | 'effort' | 'capUsd'> {
  roleId: string;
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

/** The editor's draft of a role: the model and cap as typed, the rest as main keeps it. */
export interface TeamRoleDraft extends Omit<TeamRoleView, 'model' | 'capUsd'> {
  model: string;
  cap: string;
}

export interface TeamDraft extends Pick<ModelTeamView, 'name' | 'botId' | 'style' | 'quick' | 'asks'> {
  id: string | null;
  roles: TeamRoleDraft[];
}

/** A role at the end of the line, with an id no other role has. */
export function newRole(roles: readonly TeamRoleDraft[], kind: TeamRoleKind, engine: BotEngineChoice, effort: TeamEffort | null = null): TeamRoleDraft {
  let n = 1;
  while (roles.some((r) => r.id === `r${String(n)}`)) n += 1;
  const role = { id: `r${String(n)}`, kind, label: '', part: null, botId: null, engine, model: '', effort, stage: roles.length, reviews: null, backups: [], cap: '', minutes: null };
  return withKind(role, kind);
}

export function draftOf(team: ModelTeamView): TeamDraft {
  const { id, name, botId, style, quick, asks } = team;
  return { id, name, botId, style, quick, asks, roles: team.roles.map(({ model, capUsd, ...r }) => ({ ...r, model: model ?? '', cap: capUsd === null ? '' : String(capUsd) })) };
}

/** Another kind names the role again, and only a reviewer sends work back. */
export function withKind(role: TeamRoleDraft, kind: TeamRoleKind): TeamRoleDraft {
  return { ...role, kind, label: '', reviews: kind === 'reviewer' ? (role.reviews ?? { ...REVIEW_DEFAULT }) : null };
}

/** The roles with their steps closed up: 0, 1, 2 with no gap, and a step of its own for one that has none. */
export function settled(roles: readonly TeamRoleDraft[]): TeamRoleDraft[] {
  const stepOf = (r: TeamRoleDraft, i: number): number => r.stage ?? roles.length + i;
  const steps = [...new Set(roles.flatMap((r, i) => (r.kind === 'sidekick' ? [] : [stepOf(r, i)])))].sort((a, b) => a - b);
  return roles.map((r, i) => {
    const stage = r.kind === 'sidekick' ? null : steps.indexOf(stepOf(r, i));
    return { ...r, stage, reviews: stage === 0 ? null : r.reviews };
  });
}

/** A new engine starts on its own default model, and keeps the effort only where it has it and the cap only where a run can cost money. */
export function withEngine(role: TeamRoleDraft, engine: BotEngineChoice): TeamRoleDraft {
  return { ...role, engine, model: engine === role.engine ? role.model : '', cap: capsRole(engine) ? role.cap : '', effort: role.effort !== null && effortLevels(engine).includes(role.effort) ? role.effort : null };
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

/** Whether main would take what is typed as a model name; blank is the engine's default. */
export function isModelName(typed: string): boolean {
  const model = typed.trim();
  return model === '' || (model.length <= MODEL_MAX && MODEL_ID.test(model));
}

export type TeamProblem = 'nameBlank' | 'botMissing' | 'labelBlank' | 'modelInvalid' | 'capInvalid';

export type TeamRoleProblem = Extract<TeamProblem, 'labelBlank' | 'modelInvalid' | 'capInvalid'>;

export function roleProblems(r: TeamRoleDraft): TeamRoleProblem[] {
  const out: TeamRoleProblem[] = [];
  if (r.kind === 'custom' && (r.label.trim() === '' || CONTROL.test(r.label))) out.push('labelBlank');
  if (!isModelName(r.model)) out.push('modelInvalid');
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

/** What a role is called: the person's name for it, else its kind; null for one of their own with no name yet. */
export function roleLabel(r: Pick<TeamRoleView, 'kind' | 'label'>): string | null {
  const label = r.label.trim();
  if (label !== '') return label;
  return r.kind === 'custom' ? null : translate(KIND_TEXT[r.kind]);
}

/** `label`, or with the first free number after it when another role has that name. */
function freeLabel(label: string, taken: Set<string>): string {
  let free = label;
  for (let n = 2; taken.has(free.toLowerCase()); n++) free = `${label.slice(0, TEAM_ROLE_LABEL_MAX - String(n).length - 1)} ${String(n)}`;
  taken.add(free.toLowerCase());
  return free;
}

/** The roles as main takes them; null while the draft has a problem. */
export function rolesOf(draft: TeamDraft): TeamRoleView[] | null {
  const roles: TeamRoleView[] = [];
  const taken = new Set<string>();
  for (const { cap, model: typed, ...r } of settled(draft.roles)) {
    const capUsd = parseCap(cap);
    if (capUsd === 'bad') return null;
    const label = roleLabel(r);
    if (label === null) return null;
    const model = typed.trim() === '' ? null : typed.trim();
    if (!isModelName(typed)) return null;
    roles.push({
      ...r,
      part: r.part?.trim() || null,
      label: freeLabel(label, taken),
      model,
      effort: r.effort !== null && effortLevels(r.engine).includes(r.effort) ? r.effort : null,
      backups: r.backups.filter((b) => b.engine !== r.engine || b.model !== model),
      capUsd,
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

/** A value main may leave as null: undefined when it is neither null nor what `read` takes. */
const orNull = <T>(v: unknown, read: (x: unknown) => T | null): T | null | undefined => (v === null ? null : (read(v) ?? undefined));

/** The fields a role has both in a team and in a run of it. */
function readPick(v: Record<string, unknown>): Pick<TeamRoleView, 'kind' | 'label' | 'engine' | 'model' | 'effort' | 'capUsd'> | null {
  const kind = oneOf(TEAM_ROLE_KINDS, v.kind);
  const engine = oneOf(BOT_ENGINE_CHOICES, v.engine);
  const label = str(v.label);
  const effort = orNull(v.effort, (x) => oneOf(TEAM_EFFORTS, x));
  const model = orNull(v.model, str);
  const capUsd = orNull(v.capUsd, num);
  if (kind === null || engine === null || label === null || effort === undefined || model === undefined || capUsd === undefined) return null;
  return { kind, label, engine, model, effort, capUsd };
}

function readBackup(v: unknown): TeamRoleView['backups'][number] | null {
  if (!isRecord(v)) return null;
  const engine = oneOf(BOT_ENGINE_CHOICES, v.engine);
  const model = orNull(v.model, str);
  return engine === null || model === undefined ? null : { engine, model };
}

export function readRole(v: unknown): TeamRoleView | null {
  if (!isRecord(v) || !Array.isArray(v.backups)) return null;
  const pick = readPick(v);
  const id = str(v.id);
  const part = orNull(v.part, str);
  const botId = orNull(v.botId, str);
  const stage = orNull(v.stage, num);
  const minutes = orNull(v.minutes, num);
  const reviews = orNull(v.reviews, (x) => {
    const sendBacks = isRecord(x) ? num(x.sendBacks) : null;
    return sendBacks === null ? null : { sendBacks };
  });
  const backups = v.backups.map(readBackup);
  if (pick === null || id === null || part === undefined || botId === undefined || stage === undefined || minutes === undefined || reviews === undefined) return null;
  if (backups.some((b) => b === null)) return null;
  return { id, ...pick, part, botId, stage, reviews, backups: backups as TeamRoleView['backups'], minutes };
}

export function readTeam(v: unknown): ModelTeamView | null {
  if (!isRecord(v) || !Array.isArray(v.roles)) return null;
  const id = str(v.id);
  const name = str(v.name);
  const botId = str(v.botId);
  const updatedAt = str(v.updatedAt);
  const roles = v.roles.map(readRole);
  const style = oneOf(['work', 'compare'], v.style);
  const asks = num(v.asks);
  if (id === null || name === null || botId === null || updatedAt === null || style === null || asks === null || typeof v.quick !== 'boolean') return null;
  if (roles.some((r) => r === null)) return null;
  return { id, name, botId, style, quick: v.quick, asks, roles: roles as TeamRoleView[], updatedAt };
}

/** A draft as this computer kept it: a team, with each cap as it was typed. */
export function readDraft(v: unknown): TeamDraft | null {
  if (!isRecord(v) || !Array.isArray(v.roles)) return null;
  const typed: readonly unknown[] = v.roles;
  const caps = typed.map((r) => (isRecord(r) ? str(r.cap) : null));
  const team = readTeam({ ...v, id: v.id ?? '', updatedAt: '', roles: typed.map((r) => (isRecord(r) ? { ...r, capUsd: null } : r)) });
  if (team === null || caps.includes(null)) return null;
  const draft = draftOf(team);
  return { ...draft, id: team.id === '' ? null : team.id, roles: draft.roles.map((r, i) => ({ ...r, cap: caps[i] ?? '' })) };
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

const ROLE_RUN_STATUSES = ['not_started', 'running', 'done', 'error', 'cancelled', 'budget', 'cap', 'interrupted'] as const;

export function readRun(v: unknown): TeamRunView | null {
  if (!isRecord(v) || !Array.isArray(v.roles)) return null;
  const id = str(v.id);
  const startedAt = str(v.startedAt);
  const status = oneOf(TEAM_RUN_STATUSES, v.status);
  const sentBack = num(v.sentBack);
  if (id === null || startedAt === null || status === null || sentBack === null) return null;
  const roles: TeamRoleRunView[] = [];
  for (const r of v.roles) {
    if (!isRecord(r)) return null;
    const role = readPick(r);
    const roleId = str(r.roleId);
    if (role === null || roleId === null) return null;
    const estimate = readRoleEstimate(r.estimate);
    const roleStatus = oneOf(ROLE_RUN_STATUSES, r.status);
    const threadId = str(r.threadId);
    const turns = num(r.turns);
    if (estimate === null || roleStatus === null || threadId === null || turns === null) return null;
    roles.push({
      ...role,
      roleId,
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
