/**
 * Money on the usage screen, for engines that run on the person's own API key. The ledger's day
 * and bot totals mix every engine, so these figures come from usage.engines, which names the engine
 * of each sum: asked for the last 1, 2, ... 14 days, the differences are each day's exact spending.
 */
import type { MajarraBridge } from '../bridge';
import { fetchEngineUsage, USAGE_DAYS, type UsageEngineView } from './api';
import { KEYED_ENGINES, MIXED_ENGINES, payerOf } from './engineKinds';

export const MONEY_DAYS = USAGE_DAYS;
export const MONEY_MONTH = 30;

/** One provider's spending. Sums are dollars; `days` is oldest first, today last. */
export interface MoneyRow {
  engine: string;
  runs: number;
  today: number;
  week: number;
  month: number;
  days: readonly number[];
  estimated: boolean;
  /** Runs this month that reported no cost, so they are in no sum. */
  uncosted: number;
}

export interface MoneyView {
  rows: readonly MoneyRow[];
  today: number;
  week: number;
  weekBefore: number;
  month: number;
  days: readonly number[];
  estimated: boolean;
  uncosted: number;
  /** Nothing but API keys cost money in these 30 days, so the ledger's own totals are theirs alone. */
  only: boolean;
}

/** Whole nano-dollars, as the ledger adds up, so differences stay exact. */
const nano = (usd: number) => Math.round(usd * 1e9);
const usd = (n: number) => Math.max(0, n) / 1e9;
const ORDER = [...KEYED_ENGINES, ...MIXED_ENGINES];

function spent(rows: readonly UsageEngineView[], engine: string): number {
  return rows.filter((r) => r.engine === engine).reduce((s, r) => s + nano(r.costUsd), 0);
}

/**
 * `running[k]` is usage.engines over the last k + 1 days; `month` is the same over 30. Null when no
 * API key paid for anything in the month.
 */
export function moneyView(running: readonly (readonly UsageEngineView[])[], month: readonly UsageEngineView[]): MoneyView | null {
  const engines = [...new Set(month.filter((r) => payerOf(r.engine, r.costedRuns > 0) === 'key').map((r) => r.engine))].sort(
    (a, b) => ORDER.indexOf(a) - ORDER.indexOf(b),
  );
  if (engines.length === 0) return null;
  const n = running.length;
  const rows = engines.map((engine): MoneyRow => {
    const upTo = running.map((r) => spent(r, engine));
    const mine = month.filter((r) => r.engine === engine);
    return {
      engine,
      runs: mine.reduce((s, r) => s + r.runs, 0),
      today: usd(upTo[0] ?? 0),
      week: usd(upTo[Math.min(6, n - 1)] ?? 0),
      month: usd(spent(month, engine)),
      days: upTo.map((v, k) => usd(v - (k === 0 ? 0 : (upTo[k - 1] ?? 0)))).reverse(),
      estimated: mine.some((r) => r.costEstimated && r.costedRuns > 0),
      uncosted: mine.reduce((s, r) => s + (r.runs - r.costedRuns), 0),
    };
  });
  const add = (pick: (r: MoneyRow) => number) => usd(rows.reduce((s, r) => s + nano(pick(r)), 0));
  const days = Array.from({ length: n }, (_, i) => add((r) => r.days[i] ?? 0));
  const week = add((r) => r.week);
  const fortnight = usd(days.slice(-14).reduce((s, d) => s + nano(d), 0));
  return {
    rows,
    today: add((r) => r.today),
    week,
    weekBefore: usd(nano(fortnight) - nano(week)),
    month: add((r) => r.month),
    days,
    estimated: rows.some((r) => r.estimated),
    uncosted: rows.reduce((s, r) => s + r.uncosted, 0),
    only: month.every((r) => r.costUsd === 0 || payerOf(r.engine, r.costedRuns > 0) === 'key'),
  };
}

export type MoneyAnswer = { ok: true; money: MoneyView | null } | { ok: false };

/** One read for most people: only an API key's spending needs the day by day reads. */
export async function fetchMoney(bridge: MajarraBridge): Promise<MoneyAnswer> {
  const month = await fetchEngineUsage(bridge, MONEY_MONTH);
  if (!month) return { ok: false };
  if (moneyView([], month) === null) return { ok: true, money: null };
  const running = await Promise.all(Array.from({ length: MONEY_DAYS }, (_, k) => fetchEngineUsage(bridge, k + 1)));
  if (running.some((r) => r === null)) return { ok: false };
  return { ok: true, money: moneyView(running as UsageEngineView[][], month) };
}
