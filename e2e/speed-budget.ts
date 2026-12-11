// P1.5-Q1: the speed budget the Electron speed spec (tests/speed.spec.ts) enforces, kept free of
// Electron and Playwright so its pass and fail paths are unit-tested (unit/speed-budget.test.ts).
//
// Majarra overhead of a run = t_first_paint - t_first_token: from the moment main's orchestrator
// saw the engine's first text to the moment main learned the renderer had painted it (both ms
// from the run's start on main's monotonic clock; columns from schema-v2, P1.5-B5).

/** Overhead budget: p95 must stay strictly under this (PLAN AC18, TASKS P1.5-Q1). */
export const OVERHEAD_P95_BUDGET_MS = 150;
/** Runs the spec measures; fewer measured runs fail the budget. */
export const SPEED_RUNS = 20;

/** The telemetry the spec reads back from each run row. */
export interface RunTiming {
  readonly id: string;
  readonly t_first_token: number | null;
  readonly t_first_paint: number | null;
}

export interface OverheadSamples {
  /** One overhead per run that has both stamps, in run order. */
  readonly samples: readonly number[];
  /** Runs missing t_first_token or t_first_paint. */
  readonly missing: readonly string[];
}

export interface SpeedSummary {
  readonly count: number;
  readonly p50: number;
  readonly p95: number;
  readonly max: number;
}

export interface BudgetVerdict {
  readonly ok: boolean;
  /** Why it failed; empty when ok. */
  readonly reasons: readonly string[];
}

export interface BudgetOptions {
  readonly p95BudgetMs?: number;
  readonly minCount?: number;
}

export function overheadsFromRuns(runs: readonly RunTiming[]): OverheadSamples {
  const samples: number[] = [];
  const missing: string[] = [];
  for (const run of runs) {
    if (run.t_first_token === null || run.t_first_paint === null) missing.push(run.id);
    else samples.push(run.t_first_paint - run.t_first_token);
  }
  return { samples, missing };
}

/**
 * Nearest-rank percentile (p in (0, 100]): the smallest sample with at least p% of samples at or
 * below it. With 20 samples p95 is the 19th smallest, so one outlier run cannot fail the job on
 * its own, two can. NaN for no samples.
 */
export function percentile(samples: readonly number[], p: number): number {
  if (!(p > 0 && p <= 100)) throw new RangeError(`percentile must be in (0, 100], got ${p}`);
  if (samples.length === 0) return Number.NaN;
  const sorted = [...samples].sort((a, b) => a - b);
  const rank = Math.ceil((p / 100) * sorted.length);
  return sorted[rank - 1] as number;
}

export function summarize(samples: readonly number[]): SpeedSummary {
  return {
    count: samples.length,
    p50: percentile(samples, 50),
    p95: percentile(samples, 95),
    max: samples.length === 0 ? Number.NaN : Math.max(...samples),
  };
}

/** Pass only with enough clean samples and p95 strictly under the budget. */
export function evaluateBudget(measured: OverheadSamples, options: BudgetOptions = {}): BudgetVerdict {
  const budget = options.p95BudgetMs ?? OVERHEAD_P95_BUDGET_MS;
  const minCount = options.minCount ?? SPEED_RUNS;
  const reasons: string[] = [];
  if (measured.missing.length > 0) {
    reasons.push(`${measured.missing.length} run(s) without t_first_token or t_first_paint`);
  }
  if (measured.samples.some((s) => !Number.isFinite(s))) reasons.push('non-finite overhead sample');
  const negative = measured.samples.filter((s) => s < 0).length;
  if (negative > 0) reasons.push(`${negative} run(s) painted before their first token (clock bug)`);
  if (measured.samples.length < minCount) reasons.push(`only ${measured.samples.length} of ${minCount} runs measured`);
  const { p95 } = summarize(measured.samples);
  if (measured.samples.length > 0 && !(p95 < budget)) {
    reasons.push(`p95 overhead ${formatMs(p95)} is not under the ${budget} ms budget`);
  }
  return { ok: reasons.length === 0, reasons };
}

export function formatMs(ms: number): string {
  return Number.isFinite(ms) ? `${ms.toFixed(1)} ms` : 'n/a';
}

export interface SummaryContext {
  /** Runner label, e.g. "win32 x64". */
  readonly platform: string;
  /** MAJARRA_E2E_SLOW_PAINT_MS as passed to the app; 0 when unset. */
  readonly slowPaintMs: number;
  readonly p95BudgetMs?: number;
  /** Warm-engine check result text, e.g. "run 1 cold, runs 2-20 warm". */
  readonly warm?: string;
}

/** Markdown for $GITHUB_STEP_SUMMARY. */
export function formatSummaryMarkdown(summary: SpeedSummary, verdict: BudgetVerdict, ctx: SummaryContext): string {
  const budget = ctx.p95BudgetMs ?? OVERHEAD_P95_BUDGET_MS;
  const lines = [
    `### Speed budget (P1.5-Q1) on ${ctx.platform}: ${verdict.ok ? 'PASS' : 'FAIL'}`,
    '',
    'Majarra overhead per run = t_first_paint - t_first_token (FakeEngine `timed` script, one thread).',
    '',
    '| runs | p50 | p95 | max | p95 budget |',
    '| ---: | ---: | ---: | ---: | ---: |',
    `| ${summary.count} | ${formatMs(summary.p50)} | ${formatMs(summary.p95)} | ${formatMs(summary.max)} | < ${budget} ms |`,
    '',
  ];
  if (ctx.warm !== undefined) lines.push(`Warm engine: ${ctx.warm}`, '');
  if (ctx.slowPaintMs > 0) {
    lines.push(`Seeded slow paint path: MAJARRA_E2E_SLOW_PAINT_MS=${ctx.slowPaintMs} (this run is expected to fail).`, '');
  }
  for (const reason of verdict.reasons) lines.push(`- ${reason}`);
  if (verdict.reasons.length > 0) lines.push('');
  return lines.join('\n');
}
