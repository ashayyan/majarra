/**
 * Goal mode over the bridge (P11-F1, backend P11-B1 / P11-B2). Checked and never throws, like
 * routines/api.ts. Codes are main's (JOB_OPEN, NOT_FOUND, ...) or UNAVAILABLE / BAD_RESPONSE.
 */
import {
  BLOCK_PREPARED_MAX,
  BLOCK_QUESTION_MAX,
  JOB_BLOCK_KINDS,
  JOB_APP_KEY,
  JOB_STEP_APPS_MAX,
  JOB_CONNECT_APPS_MAX,
  JOB_CLARIFY_QUESTIONS_MAX,
  JOB_CLARIFY_QUESTION_MAX,
  JOB_BUDGET_MAX_USD,
  JOB_CHECK_NAME,
  JOB_DETAIL_MAX,
  JOB_MAIL_MATCH_MAX,
  JOB_WAIT_HOURS_MAX,
  JOB_GOAL_MAX,
  JOB_HELPERS_MAX,
  JOB_HELPER_STATUSES,
  JOB_HELPER_TITLE_MAX,
  JOB_ITEMS_MAX,
  JOB_ITEM_BY,
  JOB_ITEM_STATUSES,
  JOB_ITEM_TITLE_MAX,
  JOB_STATUSES,
  PARKED_KINDS,
  HELPERS_PARALLEL_MAX,
  HELPERS_PER_TASK_MAX,
  type BridgeChannel,
  type HelperLimitsView,
  type BridgeRequests,
  type JobBlock,
  type JobEvidence,
  type JobHelperView,
  type JobItemView,
  type JobUsageView,
  type JobView,
  type MajarraBridge,
} from '../bridge';

export type JobResult<T> = { ok: true; value: T } | { ok: false; code: string };

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null;
const isRef = (v: unknown): v is string => typeof v === 'string' && v !== '' && v.length <= 128;
const isTime = (v: unknown): v is string => typeof v === 'string' && v.length <= 64;
const isText = (v: unknown, max: number, min = 0): v is string => typeof v === 'string' && v.length >= min && v.length <= max;
const isCount = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v) && v >= 0;
const oneOf = <T extends string>(list: readonly T[], v: unknown): v is T => typeof v === 'string' && (list as readonly string[]).includes(v);
/** Exactly these keys (the shared schemas are strict), the optional ones allowed to be missing. */
const hasOnly = (o: Record<string, unknown>, keys: readonly string[]) => Object.keys(o).every((k) => keys.includes(k));

function readEvidence(raw: unknown): JobEvidence | null {
  if (!isRecord(raw)) return null;
  if (raw.kind === 'file' && hasOnly(raw, ['kind', 'path']) && isText(raw.path, 500, 1)) return { kind: 'file', path: raw.path };
  if (raw.kind === 'url' && hasOnly(raw, ['kind', 'url']) && isText(raw.url, 2000) && /^https?:\/\//i.test(raw.url) && URL.canParse(raw.url)) {
    return { kind: 'url', url: raw.url };
  }
  if (raw.kind === 'site' && hasOnly(raw, ['kind', 'url', 'contains']) && isText(raw.url, 2000) && /^https:\/\//i.test(raw.url) && URL.canParse(raw.url)) {
    if (raw.contains === undefined) return { kind: 'site', url: raw.url };
    return isText(raw.contains, 200, 1) ? { kind: 'site', url: raw.url, contains: raw.contains } : null;
  }
  // P12-D1: a wait for mail or a queue item, up to a week.
  const hours = raw.hours;
  const hoursOk = hours === undefined || (isCount(hours) && hours >= 1 && hours <= JOB_WAIT_HOURS_MAX);
  if (raw.kind === 'mail' && hasOnly(raw, ['kind', 'from', 'subject', 'hours']) && hoursOk) {
    const from = raw.from;
    const subject = raw.subject;
    if (from !== undefined && !isText(from, JOB_MAIL_MATCH_MAX, 1)) return null;
    if (subject !== undefined && !isText(subject, JOB_MAIL_MATCH_MAX, 1)) return null;
    if (from === undefined && subject === undefined) return null;
    return { kind: 'mail', ...(from !== undefined && { from }), ...(subject !== undefined && { subject }), ...(typeof hours === 'number' && { hours }) };
  }
  if (raw.kind === 'queue' && hasOnly(raw, ['kind', 'queue', 'hours']) && hoursOk && typeof raw.queue === 'string' && JOB_CHECK_NAME.test(raw.queue)) {
    return { kind: 'queue', queue: raw.queue, ...(typeof hours === 'number' && { hours }) };
  }
  if (raw.kind === 'document' && hasOnly(raw, ['kind', 'path', 'contains']) && isText(raw.path, 500, 5) && /\.(docx|pptx|pdf)$/i.test(raw.path)) {
    if (raw.contains === undefined) return { kind: 'document', path: raw.path };
    return isText(raw.contains, 200, 1) ? { kind: 'document', path: raw.path, contains: raw.contains } : null;
  }
  if (raw.kind === 'check' && hasOnly(raw, ['kind', 'name']) && typeof raw.name === 'string' && JOB_CHECK_NAME.test(raw.name)) {
    return { kind: 'check', name: raw.name };
  }
  return null;
}

/** A list of app keys, at most `max` long (`min` 0 for a step's needs). */
const readApps = (v: unknown, max: number, min: number): string[] | null =>
  Array.isArray(v) && v.length >= min && v.length <= max && v.every((a) => typeof a === 'string' && JOB_APP_KEY.test(a)) ? [...(v as string[])] : null;

/** A clarify block's questions: one to three short texts (P12-B11). */
const readQuestions = (v: unknown): string[] | null =>
  Array.isArray(v) && v.length >= 1 && v.length <= JOB_CLARIFY_QUESTIONS_MAX && v.every((q) => isText(q, JOB_CLARIFY_QUESTION_MAX, 1)) ? [...(v as string[])] : null;

function readBlock(raw: unknown): JobBlock | null {
  if (!isRecord(raw) || !hasOnly(raw, ['kind', 'question', 'prepared', 'position', 'apps', 'questions'])) return null;
  const { kind, question, prepared, position } = raw;
  if (!oneOf(JOB_BLOCK_KINDS, kind) || !isText(question, BLOCK_QUESTION_MAX, 1)) return null;
  if (prepared !== undefined && !isText(prepared, BLOCK_PREPARED_MAX)) return null;
  if (position !== undefined && !isCount(position)) return null;
  const apps = raw.apps === undefined ? undefined : readApps(raw.apps, JOB_CONNECT_APPS_MAX, 1);
  if (apps === null) return null;
  const questions = raw.questions === undefined ? undefined : readQuestions(raw.questions);
  if (questions === null) return null;
  return {
    kind,
    question,
    ...(prepared !== undefined && { prepared }),
    ...(position !== undefined && { position }),
    ...(apps !== undefined && { apps }),
    ...(questions !== undefined && { questions }),
  };
}

/** The steps a step waits for, by position. */
const readSteps = (v: unknown): number[] | null => (Array.isArray(v) && v.length <= JOB_ITEMS_MAX && v.every((p) => isCount(p) && p <= JOB_ITEMS_MAX) ? [...(v as number[])] : null);

/** What a parked step needs from the person. */
const readParked = (raw: unknown): NonNullable<JobItemView['parked']> | null =>
  isRecord(raw) && hasOnly(raw, ['kind', 'text']) && oneOf(PARKED_KINDS, raw.kind) && isText(raw.text, 300) ? { kind: raw.kind, text: raw.text } : null;

export function readItem(raw: unknown): JobItemView | null {
  if (!isRecord(raw) || !hasOnly(raw, ['position', 'title', 'evidence', 'status', 'attempts', 'lastFailure', 'proof', 'needs', 'pays', 'waiting', 'parent', 'by', 'after', 'parked'])) return null;
  const { position, title, status, attempts, lastFailure, proof, parent, by } = raw;
  // Agents (2026-12-19): a task its subtasks prove has no evidence of its own.
  const evidence = raw.evidence === null ? null : readEvidence(raw.evidence);
  if ((raw.evidence !== null && !evidence) || !isCount(position) || position > JOB_ITEMS_MAX || !isText(title, JOB_ITEM_TITLE_MAX, 1)) return null;
  if (!oneOf(JOB_ITEM_STATUSES, status) || !isCount(attempts)) return null;
  if (!(lastFailure === null || isText(lastFailure, JOB_DETAIL_MAX)) || !(proof === null || isText(proof, JOB_DETAIL_MAX))) return null;
  const needs = readApps(raw.needs, JOB_STEP_APPS_MAX, 0);
  if (needs === null || typeof raw.pays !== 'boolean') return null;
  if (raw.waiting !== undefined && raw.waiting !== true) return null;
  if (parent !== undefined && (!isCount(parent) || parent > JOB_ITEMS_MAX)) return null;
  if (by !== undefined && !oneOf(JOB_ITEM_BY, by)) return null;
  const after = raw.after === undefined ? undefined : readSteps(raw.after);
  const parked = raw.parked === undefined ? undefined : readParked(raw.parked);
  if (after === null || parked === null) return null;
  return {
    position,
    title,
    evidence,
    status,
    attempts,
    lastFailure,
    proof,
    needs,
    pays: raw.pays,
    ...(raw.waiting === true && { waiting: true as const }),
    ...(parent !== undefined && { parent }),
    ...(by !== undefined && { by }),
    ...(after !== undefined && { after }),
    ...(parked !== undefined && { parked }),
  };
}

const JOB_KEYS = ['id', 'threadId', 'goal', 'status', 'budgetUsd', 'block', 'items', 'spentUsd', 'spentEstimated', 'usage', 'helpers', 'createdAt', 'updatedAt'];
/** Keys a job may leave out (agents, 2026-12-19). */
const JOB_OPTIONAL_KEYS = ['persist'];
const USAGE_KEYS = ['inputTokens', 'outputTokens', 'workMs', 'runs'];

/** P11-F4: the job's tokens and working time, whole non-negative numbers and nothing more. */
function readUsage(raw: unknown): JobUsageView | null {
  if (!isRecord(raw) || !hasOnly(raw, USAGE_KEYS) || !USAGE_KEYS.every((k) => isCount(raw[k]))) return null;
  return { inputTokens: raw.inputTokens as number, outputTokens: raw.outputTokens as number, workMs: raw.workMs as number, runs: raw.runs as number };
}

const HELPER_KEYS = ['title', 'status', 'threadId', 'costUsd', 'step', 'depth'];

/** P11-B11: one helper, its title, state, chat and cost, the step that started it and how deep it is, and nothing more. */
function readHelper(raw: unknown): JobHelperView | null {
  if (!isRecord(raw) || !hasOnly(raw, HELPER_KEYS)) return null;
  const { title, status, threadId, costUsd, step, depth } = raw;
  if (!isText(title, JOB_HELPER_TITLE_MAX, 1) || !oneOf(JOB_HELPER_STATUSES, status) || !isRef(threadId)) return null;
  if (typeof costUsd !== 'number' || !Number.isFinite(costUsd) || costUsd < 0) return null;
  if (step !== undefined && (!isCount(step) || step > JOB_ITEMS_MAX)) return null;
  if (depth !== undefined && depth !== 1 && depth !== 2) return null;
  return { title, status, threadId, costUsd, ...(step !== undefined && { step }), ...(depth !== undefined && { depth }) };
}

/** One job as jobViewSchema in shared describes it, or null when the answer is off-shape. */
export function readJobView(raw: unknown): JobView | null {
  if (!isRecord(raw) || !hasOnly(raw, [...JOB_KEYS, ...JOB_OPTIONAL_KEYS]) || !JOB_KEYS.every((k) => k in raw)) return null;
  if (raw.persist !== undefined && typeof raw.persist !== 'boolean') return null;
  const { id, threadId, goal, status, budgetUsd, spentUsd, spentEstimated, createdAt, updatedAt } = raw;
  if (!isRef(id) || !isRef(threadId) || !isText(goal, JOB_GOAL_MAX, 1) || !oneOf(JOB_STATUSES, status)) return null;
  const budgetOk = budgetUsd === null || (typeof budgetUsd === 'number' && Number.isFinite(budgetUsd) && budgetUsd >= 0 && budgetUsd <= JOB_BUDGET_MAX_USD);
  if (!budgetOk || typeof spentUsd !== 'number' || !Number.isFinite(spentUsd) || spentUsd < 0) return null;
  if (typeof spentEstimated !== 'boolean') return null;
  if (!isTime(createdAt) || !isTime(updatedAt)) return null;
  const usage = readUsage(raw.usage);
  if (usage === null) return null;
  const block = raw.block === null ? null : readBlock(raw.block);
  if (raw.block !== null && block === null) return null;
  if (!Array.isArray(raw.items) || raw.items.length > JOB_ITEMS_MAX) return null;
  const items = raw.items.map(readItem);
  if (items.some((i) => i === null)) return null;
  if (!Array.isArray(raw.helpers) || raw.helpers.length > JOB_HELPERS_MAX) return null;
  const helpers = raw.helpers.map(readHelper);
  if (helpers.some((h) => h === null)) return null;
  return {
    id,
    threadId,
    goal,
    status,
    budgetUsd: budgetUsd as number | null,
    block,
    items: [...(items as JobItemView[])].sort((a, b) => a.position - b.position),
    spentUsd,
    spentEstimated,
    usage,
    helpers: helpers as JobHelperView[],
    ...(raw.persist === true && { persist: true }),
    createdAt,
    updatedAt,
  };
}

async function call<C extends BridgeChannel, T>(
  bridge: MajarraBridge,
  channel: C,
  payload: BridgeRequests[C],
  read: (data: unknown) => T | null,
): Promise<JobResult<T>> {
  let answer: unknown;
  try {
    answer = await bridge.invoke(channel, payload);
  } catch {
    return { ok: false, code: 'UNAVAILABLE' };
  }
  if (!isRecord(answer) || typeof answer.ok !== 'boolean') return { ok: false, code: 'BAD_RESPONSE' };
  if (!answer.ok) {
    const code = isRecord(answer.error) && typeof answer.error.code === 'string' ? answer.error.code : 'BAD_RESPONSE';
    return { ok: false, code };
  }
  const value = read(answer.data);
  return value === null ? { ok: false, code: 'BAD_RESPONSE' } : { ok: true, value };
}

/** Agents (2026-12-19): a chat's helper limits, whole numbers in range and nothing more. */
export function readHelperLimits(raw: unknown): HelperLimitsView | null {
  if (!isRecord(raw) || !hasOnly(raw, ['perTask', 'parallel'])) return null;
  const { perTask, parallel } = raw;
  if (!isCount(perTask) || perTask < 1 || perTask > HELPERS_PER_TASK_MAX) return null;
  if (!isCount(parallel) || parallel < 1 || parallel > HELPERS_PARALLEL_MAX) return null;
  return { perTask, parallel };
}

export const getHelperLimits = (bridge: MajarraBridge, threadId: string) => call(bridge, 'thread.helpers', { threadId }, readHelperLimits);
export const setHelperLimits = (bridge: MajarraBridge, threadId: string, limits: HelperLimitsView | null) =>
  call(bridge, 'thread.setHelpers', { threadId, limits }, readHelperLimits);

export const startJob = (bridge: MajarraBridge, input: BridgeRequests['job.start']) => call(bridge, 'job.start', input, readJobView);

/** The thread's newest job; value null when it never had one. */
export const getJob = (bridge: MajarraBridge, threadId: string) =>
  call(bridge, 'job.get', { threadId }, (data): { job: JobView | null } | null => {
    if (data === null) return { job: null };
    const job = readJobView(data);
    return job ? { job } : null;
  });

export const answerJob = (bridge: MajarraBridge, input: BridgeRequests['job.answer']) =>
  call(bridge, 'job.answer', input, (data) => (isRecord(data) && typeof data.answered === 'boolean' ? { answered: data.answered } : null));

export const cancelJob = (bridge: MajarraBridge, jobId: string) =>
  call(bridge, 'job.cancel', { jobId }, (data) => (isRecord(data) && typeof data.cancelled === 'boolean' ? { cancelled: data.cancelled } : null));

/** P12-D3: a site in the goal that often stops automated browsers, and why the app thinks so. */
export interface SiteWarningView {
  host: string;
  reason: 'known' | 'learned';
}

const SITE_WARNINGS_MAX = 5;
const SITE_HOST_MAX = 253;

function readSiteWarning(raw: unknown): SiteWarningView | null {
  if (!isRecord(raw) || !hasOnly(raw, ['host', 'reason'])) return null;
  const { host, reason } = raw;
  if (!isText(host, SITE_HOST_MAX, 1) || (reason !== 'known' && reason !== 'learned')) return null;
  return { host, reason };
}

/** P12-D3: up to five sites in a goal that often stop automated browsers. Never blocks a start. */
export const getSiteWarnings = (bridge: MajarraBridge, goal: string) =>
  call(bridge, 'job.siteWarnings', { goal: goal.slice(0, JOB_GOAL_MAX) }, (data): SiteWarningView[] | null => {
    if (!isRecord(data) || !hasOnly(data, ['warnings']) || !Array.isArray(data.warnings) || data.warnings.length > SITE_WARNINGS_MAX) return null;
    const warnings = data.warnings.map(readSiteWarning);
    return warnings.some((w) => w === null) ? null : (warnings as SiteWarningView[]);
  });

/** Listen for checked job.updated pushes. A no-op on a preload without the channel. */
export function onJobUpdated(bridge: MajarraBridge, listener: (job: JobView) => void): () => void {
  if (!bridge.onJobUpdated) return () => undefined;
  return bridge.onJobUpdated((payload) => {
    const job = readJobView(payload);
    if (job) listener(job);
  });
}

/** A job still being worked (Stop applies). */
export const isJobActive = (job: JobView) => job.status === 'planning' || job.status === 'running' || job.status === 'blocked';
