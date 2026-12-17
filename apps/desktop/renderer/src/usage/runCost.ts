import type { UsageEngineView } from './api';

/**
 * P3-F1: what a run on an engine and model really cost, from the ledger's last 30 days
 * (usage.engines). A run that reported no cost is never counted as $0: when no run on a
 * subscription tool reported one, its plan covers it; when no run on a model API had a price,
 * there is nothing to show. A model server on this PC is always free.
 */
export type RunCost =
  | { readonly kind: 'free' }
  | { readonly kind: 'average'; readonly usd: number; readonly runs: number; readonly estimated: boolean }
  | { readonly kind: 'plan' }
  | { readonly kind: 'unpriced' }
  | { readonly kind: 'none'; readonly api: boolean };

/** Engines whose model runs on this PC (cost 0, like core's local providers). */
const LOCAL_ENGINES: readonly string[] = ['ollama', 'lmstudio'];
/** Engines that call a model's API with the person's key, billed per run. */
const KEYED_ENGINES: readonly string[] = ['anthropic', 'openai', 'gemini', 'deepseek', 'xai', 'mistral', 'groq', 'openrouter'];
/**
 * P3-B6: OpenCode may run on a key billed per run or on a plan sign-in, and Majarra can't tell
 * which, so runs with no cost have no price to show, never "your plan covers it". Devin bills in
 * its own units (ACUs), never dollars here, so the same holds for it.
 */
const MIXED_ENGINES: readonly string[] = ['opencode', 'devin'];
/** Claude Code's own names, which point at the newest model of each line. */
const CLAUDE_ALIASES: readonly string[] = ['opus', 'sonnet', 'haiku'];

/** Whether a ledger row's model is the one picked; null picks every model of the engine. */
function sameModel(engine: string, picked: string | null, row: string): boolean {
  if (picked === null) return true;
  const want = picked.trim().toLowerCase();
  const have = row.toLowerCase();
  if (engine === 'claude' && CLAUDE_ALIASES.includes(want)) return have.includes(want);
  return have === want;
}

/**
 * The cost line for `engine` with `model` (null: the engine's default, so every model it ran).
 * `rows` undefined or null: not loaded, or main had no answer; only a local engine shows then.
 */
export function runCostFor(rows: readonly UsageEngineView[] | null | undefined, engine: string, model: string | null): RunCost | null {
  if (LOCAL_ENGINES.includes(engine)) return { kind: 'free' };
  if (!rows) return null;
  const mine = rows.filter((r) => r.engine === engine && sameModel(engine, model, r.model));
  const runs = mine.reduce((s, r) => s + r.runs, 0);
  const costed = mine.reduce((s, r) => s + r.costedRuns, 0);
  if (runs === 0) return { kind: 'none', api: KEYED_ENGINES.includes(engine) };
  if (costed === 0) return KEYED_ENGINES.includes(engine) || MIXED_ENGINES.includes(engine) ? { kind: 'unpriced' } : { kind: 'plan' };
  // Whole nano-dollars, like the ledger's sums.
  const nano = mine.reduce((s, r) => s + Math.round(r.costUsd * 1e9), 0);
  return {
    kind: 'average',
    usd: Math.round(nano / costed) / 1e9,
    runs: costed,
    estimated: mine.some((r) => r.costedRuns > 0 && r.costEstimated),
  };
}
