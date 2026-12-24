import type { UsageEngineView } from './api';
import { payerOf } from './engineKinds';

/**
 * P3-F1: what a run on an engine and model really cost, from the ledger's last 30 days
 * (usage.engines). Only an API key's run has a price: a subscription tool's is covered by its plan,
 * whatever the tool reports, and a model server on this PC is always free. A key's run that
 * reported no cost is never counted as $0.
 */
export type RunCost =
  | { readonly kind: 'free' }
  | { readonly kind: 'average'; readonly usd: number; readonly runs: number; readonly estimated: boolean }
  | { readonly kind: 'plan' }
  | { readonly kind: 'unpriced' }
  | { readonly kind: 'none' };

/** Whether a ledger row's model is the one picked; null picks every model of the engine. */
const sameModel = (picked: string | null, row: string): boolean => picked === null || row.toLowerCase() === picked.trim().toLowerCase();

/**
 * The cost line for `engine` with `model` (null: the engine's default, so every model it ran).
 * `rows` undefined or null: not loaded, or main had no answer; a key's engine shows nothing then.
 */
export function runCostFor(rows: readonly UsageEngineView[] | null | undefined, engine: string, model: string | null): RunCost | null {
  const payer = payerOf(engine);
  if (payer !== 'key') return { kind: payer === 'local' ? 'free' : 'plan' };
  if (!rows) return null;
  const mine = rows.filter((r) => r.engine === engine && sameModel(model, r.model));
  const runs = mine.reduce((s, r) => s + r.runs, 0);
  const costed = mine.reduce((s, r) => s + r.costedRuns, 0);
  if (runs === 0) return { kind: 'none' };
  if (costed === 0) return { kind: 'unpriced' };
  // Whole nano-dollars, like the ledger's sums.
  const nano = mine.reduce((s, r) => s + Math.round(r.costUsd * 1e9), 0);
  return {
    kind: 'average',
    usd: Math.round(nano / costed) / 1e9,
    runs: costed,
    estimated: mine.some((r) => r.costedRuns > 0 && r.costEstimated),
  };
}
