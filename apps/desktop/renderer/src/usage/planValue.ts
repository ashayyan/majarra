import type { MajarraBridge } from '../bridge';

/**
 * Plan value (2026-12-17): the renderer's side of usage.planValue, usage.setPlanPrice and
 * usage.refreshPrices. Every answer is checked field by field (mirroring the shared schemas);
 * anything off-shape reads as no answer, never as $0.
 */

export type PriceSourceKind = 'pinned' | 'fetched';

export interface PriceSourceView {
  kind: PriceSourceKind;
  name: string;
  /** YYYY-MM-DD: the day the list was taken. */
  date: string;
}

export interface ListPriceView {
  input: number;
  output: number;
  cacheRead?: number;
  cacheWrite?: number;
}

export interface PlanValueModelView {
  model: string;
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
  /** All five dollar figures are null together when no list names the model. */
  inputUsd: number | null;
  outputUsd: number | null;
  cacheReadUsd: number | null;
  cacheWriteUsd: number | null;
  listUsd: number | null;
  priceSource: PriceSourceKind | null;
}

export interface PlanValueAccountView {
  engine: string;
  planName: string | null;
  monthlyUsd: number | null;
  runs: number;
  costUsd: number;
  listUsd: number;
  unpricedTokens: number;
  models: PlanValueModelView[];
}

export interface PlanValueView {
  month: string;
  from: string;
  to: string;
  source: PriceSourceView;
  accounts: PlanValueAccountView[];
}

export interface PriceChangeView {
  model: string;
  before: ListPriceView;
  after: ListPriceView;
}

export type RefreshFailure = 'network' | 'status' | 'tooLarge' | 'invalid' | 'unavailable';

export type RefreshResult =
  | { ok: true; source: PriceSourceView; changes: PriceChangeView[]; changedCount: number; addedCount: number; modelCount: number }
  | { ok: false; reason: RefreshFailure };

/** Highest plan price main accepts (PLAN_MONTHLY_USD_MAX). */
export const PLAN_MONTHLY_USD_MAX = 100_000;
/** Longest plan name main accepts (PLAN_NAME_MAX). */
export const PLAN_NAME_MAX = 60;

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const isCount = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v) && v >= 0;
const isUsd = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && v >= 0;
const isDay = (v: unknown): v is string => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v);
const isKind = (v: unknown): v is PriceSourceKind => v === 'pinned' || v === 'fetched';
const hasOnly = (r: Record<string, unknown>, keys: readonly string[]): boolean => Object.keys(r).every((k) => keys.includes(k));

export function readPriceSource(raw: unknown): PriceSourceView | null {
  if (!isRecord(raw) || !hasOnly(raw, ['kind', 'name', 'date'])) return null;
  if (!isKind(raw.kind) || typeof raw.name !== 'string' || raw.name.length === 0 || raw.name.length > 64 || !isDay(raw.date)) return null;
  return { kind: raw.kind, name: raw.name, date: raw.date };
}

function readListPrice(raw: unknown): ListPriceView | null {
  if (!isRecord(raw) || !hasOnly(raw, ['input', 'output', 'cacheRead', 'cacheWrite'])) return null;
  if (!isUsd(raw.input) || !isUsd(raw.output)) return null;
  if (raw.cacheRead !== undefined && !isUsd(raw.cacheRead)) return null;
  if (raw.cacheWrite !== undefined && !isUsd(raw.cacheWrite)) return null;
  return {
    input: raw.input,
    output: raw.output,
    ...(raw.cacheRead !== undefined && { cacheRead: raw.cacheRead }),
    ...(raw.cacheWrite !== undefined && { cacheWrite: raw.cacheWrite }),
  };
}

const MODEL_KEYS = ['model', 'inputTokens', 'outputTokens', 'cacheReadTokens', 'cacheWriteTokens', 'inputUsd', 'outputUsd', 'cacheReadUsd', 'cacheWriteUsd', 'listUsd', 'priceSource'] as const;

function readModel(raw: unknown): PlanValueModelView | null {
  if (!isRecord(raw) || !hasOnly(raw, MODEL_KEYS)) return null;
  if (typeof raw.model !== 'string' || raw.model.length > 128) return null;
  if (![raw.inputTokens, raw.outputTokens, raw.cacheReadTokens, raw.cacheWriteTokens].every(isCount)) return null;
  const money = [raw.inputUsd, raw.outputUsd, raw.cacheReadUsd, raw.cacheWriteUsd, raw.listUsd];
  const priced = money.every(isUsd) && isKind(raw.priceSource);
  const unpriced = money.every((m) => m === null) && raw.priceSource === null;
  if (!priced && !unpriced) return null;
  return {
    model: raw.model,
    inputTokens: raw.inputTokens as number,
    outputTokens: raw.outputTokens as number,
    cacheReadTokens: raw.cacheReadTokens as number,
    cacheWriteTokens: raw.cacheWriteTokens as number,
    inputUsd: raw.inputUsd as number | null,
    outputUsd: raw.outputUsd as number | null,
    cacheReadUsd: raw.cacheReadUsd as number | null,
    cacheWriteUsd: raw.cacheWriteUsd as number | null,
    listUsd: raw.listUsd as number | null,
    priceSource: raw.priceSource as PriceSourceKind | null,
  };
}

function readAccount(raw: unknown): PlanValueAccountView | null {
  const keys = ['engine', 'planName', 'monthlyUsd', 'runs', 'costUsd', 'listUsd', 'unpricedTokens', 'models'];
  if (!isRecord(raw) || !hasOnly(raw, keys)) return null;
  if (typeof raw.engine !== 'string' || !/^[a-z0-9][a-z0-9._-]{0,63}$/.test(raw.engine)) return null;
  if (raw.planName !== null && (typeof raw.planName !== 'string' || raw.planName.length === 0 || raw.planName.length > PLAN_NAME_MAX)) return null;
  if (raw.monthlyUsd !== null && (!isUsd(raw.monthlyUsd) || raw.monthlyUsd > PLAN_MONTHLY_USD_MAX)) return null;
  if (!isCount(raw.runs) || !isUsd(raw.costUsd) || !isUsd(raw.listUsd) || !isCount(raw.unpricedTokens) || !Array.isArray(raw.models)) return null;
  const models = raw.models.map(readModel);
  if (models.some((m) => m === null)) return null;
  return {
    engine: raw.engine,
    planName: raw.planName as string | null,
    monthlyUsd: raw.monthlyUsd as number | null,
    runs: raw.runs,
    costUsd: raw.costUsd,
    listUsd: raw.listUsd,
    unpricedTokens: raw.unpricedTokens,
    models: models as PlanValueModelView[],
  };
}

/** One usage.planValue answer, or null. */
export function readPlanValue(raw: unknown): PlanValueView | null {
  if (!isRecord(raw) || !hasOnly(raw, ['month', 'from', 'to', 'source', 'accounts'])) return null;
  if (typeof raw.month !== 'string' || !/^\d{4}-\d{2}$/.test(raw.month) || !isDay(raw.from) || !isDay(raw.to)) return null;
  const source = readPriceSource(raw.source);
  if (!source || !Array.isArray(raw.accounts)) return null;
  const accounts = raw.accounts.map(readAccount);
  if (accounts.some((a) => a === null)) return null;
  return { month: raw.month, from: raw.from, to: raw.to, source, accounts: accounts as PlanValueAccountView[] };
}

/** One usage.refreshPrices answer, or null. */
export function readRefresh(raw: unknown): RefreshResult | null {
  if (!isRecord(raw)) return null;
  if (raw.ok === false) {
    const reasons = ['network', 'status', 'tooLarge', 'invalid'];
    return hasOnly(raw, ['ok', 'reason']) && typeof raw.reason === 'string' && reasons.includes(raw.reason)
      ? { ok: false, reason: raw.reason as RefreshFailure }
      : null;
  }
  if (raw.ok !== true || !hasOnly(raw, ['ok', 'source', 'changes', 'changedCount', 'addedCount', 'modelCount'])) return null;
  const source = readPriceSource(raw.source);
  if (!source || !Array.isArray(raw.changes) || !isCount(raw.changedCount) || !isCount(raw.addedCount) || !isCount(raw.modelCount)) return null;
  const changes: PriceChangeView[] = [];
  for (const c of raw.changes) {
    if (!isRecord(c) || typeof c.model !== 'string' || c.model.length === 0 || c.model.length > 128) return null;
    const before = readListPrice(c.before);
    const after = readListPrice(c.after);
    if (!before || !after) return null;
    changes.push({ model: c.model, before, after });
  }
  return { ok: true, source, changes, changedCount: raw.changedCount, addedCount: raw.addedCount, modelCount: raw.modelCount };
}

type Reply = { ok: true; data: unknown } | { ok: false; code: string };

async function call(run: () => Promise<unknown>): Promise<Reply> {
  let reply: unknown;
  try {
    reply = await run();
  } catch {
    return { ok: false, code: 'UNAVAILABLE' };
  }
  if (!isRecord(reply) || typeof reply.ok !== 'boolean') return { ok: false, code: 'BAD_RESPONSE' };
  if (reply.ok) return { ok: true, data: reply.data };
  return { ok: false, code: isRecord(reply.error) && typeof reply.error.code === 'string' ? reply.error.code : 'BAD_RESPONSE' };
}

export type PlanValueResult = { ok: true; value: PlanValueView } | { ok: false; code: string };

/** An older main has no such channel: NOT_IMPLEMENTED, so the block stays out of the way. */
export async function fetchPlanValue(bridge: MajarraBridge): Promise<PlanValueResult> {
  if (!bridge.channels.includes('usage.planValue')) return { ok: false, code: 'NOT_IMPLEMENTED' };
  const reply = await call(() => bridge.invoke('usage.planValue', {}));
  if (!reply.ok) return reply;
  const value = readPlanValue(reply.data);
  return value ? { ok: true, value } : { ok: false, code: 'BAD_RESPONSE' };
}

export async function savePlanPrice(
  bridge: MajarraBridge,
  engine: string,
  planName: string | null,
  monthlyUsd: number | null,
): Promise<boolean> {
  const reply = await call(() => bridge.invoke('usage.setPlanPrice', { engine, planName, monthlyUsd }));
  return reply.ok;
}

export async function refreshPrices(bridge: MajarraBridge): Promise<RefreshResult> {
  const reply = await call(() => bridge.invoke('usage.refreshPrices', {}));
  if (!reply.ok) return { ok: false, reason: 'unavailable' };
  return readRefresh(reply.data) ?? { ok: false, reason: 'unavailable' };
}

/**
 * A typed monthly price: "", or a plain amount with at most two decimals ("$" and spaces set
 * aside). undefined when it is not one, null for empty (cleared).
 */
export function parseMonthlyPrice(text: string): number | null | undefined {
  const plain = text.replace(/[\s$,]/g, '');
  if (plain === '') return null;
  if (!/^\d{1,6}(\.\d{1,2})?$/.test(plain)) return undefined;
  const n = Number(plain);
  return n <= PLAN_MONTHLY_USD_MAX ? n : undefined;
}
