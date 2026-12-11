import { describe, expect, it } from 'vitest';
import {
  OVERHEAD_P95_BUDGET_MS,
  SPEED_RUNS,
  evaluateBudget,
  formatSummaryMarkdown,
  overheadsFromRuns,
  percentile,
  summarize,
  type RunTiming,
} from '../speed-budget.js';

// P1.5-Q1: the budget evaluator behind tests/speed.spec.ts. Its failure path is proven here
// without Electron; the Electron side is proven by MAJARRA_E2E_SLOW_PAINT_MS (see the spec).

const runs = (overheads: readonly number[]): RunTiming[] =>
  overheads.map((o, i) => ({ id: `r${i + 1}`, t_first_token: 40, t_first_paint: 40 + o }));

describe('percentile (nearest rank)', () => {
  it('picks the 19th of 20 for p95 and the 10th for p50', () => {
    const samples = Array.from({ length: 20 }, (_, i) => i + 1).reverse();
    expect(percentile(samples, 95)).toBe(19);
    expect(percentile(samples, 50)).toBe(10);
    expect(percentile(samples, 100)).toBe(20);
  });

  it('handles one sample, none, and rejects a bad p', () => {
    expect(percentile([7], 95)).toBe(7);
    expect(percentile([], 95)).toBeNaN();
    expect(() => percentile([1], 0)).toThrow(RangeError);
    expect(() => percentile([1], 101)).toThrow(RangeError);
  });

  it('does not reorder the caller’s array', () => {
    const samples = [3, 1, 2];
    percentile(samples, 50);
    expect(samples).toEqual([3, 1, 2]);
  });
});

describe('overheadsFromRuns', () => {
  it('subtracts first token from first paint and lists runs missing either', () => {
    const measured = overheadsFromRuns([
      { id: 'a', t_first_token: 40, t_first_paint: 72.5 },
      { id: 'b', t_first_token: null, t_first_paint: 50 },
      { id: 'c', t_first_token: 30, t_first_paint: null },
    ]);
    expect(measured.samples).toEqual([32.5]);
    expect(measured.missing).toEqual(['b', 'c']);
  });
});

describe('evaluateBudget', () => {
  it('passes 20 runs well under budget', () => {
    const verdict = evaluateBudget(overheadsFromRuns(runs(Array.from({ length: SPEED_RUNS }, (_, i) => 20 + i))));
    expect(verdict).toEqual({ ok: true, reasons: [] });
  });

  it('tolerates one slow outlier in 20 but not two (p95 = 19th of 20)', () => {
    const fast = Array.from({ length: 19 }, () => 30);
    expect(evaluateBudget(overheadsFromRuns(runs([...fast, 900]))).ok).toBe(true);
    const verdict = evaluateBudget(overheadsFromRuns(runs([...fast.slice(1), 900, 900])));
    expect(verdict.ok).toBe(false);
    expect(verdict.reasons.join('\n')).toMatch(/p95 overhead 900\.0 ms is not under the 150 ms budget/);
  });

  it('fails exactly at the budget: p95 must be strictly under it', () => {
    const verdict = evaluateBudget(overheadsFromRuns(runs(Array.from({ length: 20 }, () => OVERHEAD_P95_BUDGET_MS))));
    expect(verdict.ok).toBe(false);
  });

  it('fails a seeded slow paint path: every run 300 ms later (MAJARRA_E2E_SLOW_PAINT_MS=300)', () => {
    const verdict = evaluateBudget(overheadsFromRuns(runs(Array.from({ length: 20 }, () => 30 + 300))));
    expect(verdict.ok).toBe(false);
  });

  it('fails when runs are missing a paint or too few were measured', () => {
    const measured = overheadsFromRuns([...runs(Array.from({ length: 18 }, () => 30)), { id: 'x', t_first_token: 10, t_first_paint: null }]);
    const verdict = evaluateBudget(measured);
    expect(verdict.ok).toBe(false);
    expect(verdict.reasons).toEqual(['1 run(s) without t_first_token or t_first_paint', 'only 18 of 20 runs measured']);
    expect(evaluateBudget(overheadsFromRuns([])).ok).toBe(false);
  });

  it('fails a paint stamped before its first token', () => {
    const verdict = evaluateBudget(overheadsFromRuns(runs([...Array.from({ length: 19 }, () => 30), -5])));
    expect(verdict.ok).toBe(false);
    expect(verdict.reasons[0]).toMatch(/before their first token/);
  });

  it('honours a custom budget and count', () => {
    expect(evaluateBudget(overheadsFromRuns(runs([60, 70])), { p95BudgetMs: 50, minCount: 2 }).ok).toBe(false);
    expect(evaluateBudget(overheadsFromRuns(runs([30, 40])), { p95BudgetMs: 50, minCount: 2 }).ok).toBe(true);
  });
});

describe('formatSummaryMarkdown', () => {
  it('writes count, p50, p95, max and the verdict', () => {
    const measured = overheadsFromRuns(runs(Array.from({ length: 20 }, (_, i) => i + 1)));
    const md = formatSummaryMarkdown(summarize(measured.samples), evaluateBudget(measured), {
      platform: 'win32 x64',
      slowPaintMs: 0,
      warm: 'run 1 cold, runs 2-20 warm',
    });
    expect(md).toContain('on win32 x64: PASS');
    expect(md).toContain('| 20 | 10.0 ms | 19.0 ms | 20.0 ms | < 150 ms |');
    expect(md).toContain('Warm engine: run 1 cold, runs 2-20 warm');
    expect(md).not.toContain('MAJARRA_E2E_SLOW_PAINT_MS');
  });

  it('marks a failing seeded run and lists the reasons', () => {
    const measured = overheadsFromRuns(runs(Array.from({ length: 20 }, () => 330)));
    const md = formatSummaryMarkdown(summarize(measured.samples), evaluateBudget(measured), {
      platform: 'linux x64',
      slowPaintMs: 300,
    });
    expect(md).toContain('on linux x64: FAIL');
    expect(md).toContain('MAJARRA_E2E_SLOW_PAINT_MS=300');
    expect(md).toContain('- p95 overhead 330.0 ms is not under the 150 ms budget');
  });
});
