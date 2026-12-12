/**
 * P1-B5: the usage ledger. `result` rows are the truth for tokens and cost; OTel rows are a
 * cross-check per run and a fallback for a cost the result did not carry, never added on top.
 * Days are local: this file runs in Asia/Riyadh (UTC+3, no DST) to make the boundary visible.
 */
process.env.TZ = 'Asia/Riyadh';

import type { DatabaseSync } from 'node:sqlite';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import {
  RECONCILE_TOLERANCE,
  UsageLedger,
  localDay,
  localDayBounds,
  reconcileRun,
  type UsageTotals,
} from '../../src/ledger/usage-ledger.js';
import { openDatabase, runMigrations } from '../../src/store/index.js';

afterAll(() => {
  delete process.env.TZ;
});

/** 2026-12-11 13:00 in Riyadh. */
const NOW = new Date('2026-12-11T10:00:00.000Z');
const THREAD = '6f1c2a4e-8b3d-4c5e-9f7a-1b2c3d4e5f60';

let db: DatabaseSync;
let ledger: UsageLedger;
let n = 0;

beforeEach(() => {
  db = openDatabase(':memory:');
  runMigrations(db);
  db.prepare("INSERT INTO thread (id, title, created_at, updated_at) VALUES (?, 'x', 'a', 'a')").run(THREAD);
  ledger = new UsageLedger({ db, now: () => NOW });
});

function run(id: string, startedAt = '2026-12-11T08:00:00.000Z', status = 'done', thread = THREAD): string {
  db.prepare(
    "INSERT INTO run (id, thread_id, engine, status, started_at, ended_at) VALUES (?, ?, 'claude', ?, ?, ?)",
  ).run(id, thread, status, startedAt, status === 'running' ? null : startedAt);
  return id;
}

interface Row {
  runId?: string | null;
  source?: 'result' | 'otel' | 'api';
  input?: number;
  output?: number;
  cacheRead?: number;
  cacheWrite?: number;
  cost?: number | null;
  model?: string | null;
  purpose?: 'foreground' | 'background';
  at?: string;
}

function usage(row: Row): void {
  n += 1;
  db.prepare(
    `INSERT INTO usage_event (id, run_id, engine, model, source, input_tokens, output_tokens, cache_read_tokens,
       cache_write_tokens, cost_usd, created_at, purpose)
     VALUES (?, ?, 'claude', ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    `u${n}`,
    row.runId ?? null,
    row.model ?? null,
    row.source ?? 'result',
    row.input ?? 0,
    row.output ?? 0,
    row.cacheRead ?? 0,
    row.cacheWrite ?? 0,
    row.cost === undefined ? 0.1 : row.cost,
    row.at ?? '2026-12-11T08:00:01.000Z',
    row.purpose ?? 'foreground',
  );
}

const daily = (): Record<string, unknown>[] =>
  db.prepare('SELECT * FROM usage_daily ORDER BY day, purpose, model').all() as Record<string, unknown>[];

const totals = (t: Partial<UsageTotals>): UsageTotals => ({
  inputTokens: 0,
  outputTokens: 0,
  cacheReadTokens: 0,
  cacheWriteTokens: 0,
  costUsd: null,
  ...t,
});

describe('reconcileRun', () => {
  const result = totals({ inputTokens: 10, outputTokens: 20, cacheReadTokens: 300, cacheWriteTokens: 40, costUsd: 0.1 });

  it('takes tokens and cost from the result and calls OTel within ±2% a match', () => {
    expect(RECONCILE_TOLERANCE).toBe(0.02);
    for (const otelCost of [0.1, 0.098, 0.102]) {
      expect(reconcileRun(result, totals({ inputTokens: 9, outputTokens: 1, costUsd: otelCost }))).toEqual({
        inputTokens: 10,
        outputTokens: 20,
        cacheReadTokens: 300,
        cacheWriteTokens: 40,
        tokens: 370,
        costUsd: 0.1,
        costSource: 'result',
        otelCostUsd: otelCost,
        reconciliation: 'match',
        costStatus: 'reported',
      });
    }
  });

  it('calls OTel outside ±2% a mismatch, and still uses only the result', () => {
    for (const otelCost of [0.0979, 0.1021, 0, 1]) {
      const r = reconcileRun(result, totals({ costUsd: otelCost }));
      expect(r).toMatchObject({ reconciliation: 'mismatch', costUsd: 0.1, costSource: 'result', tokens: 370 });
    }
  });

  it('never adds the two sources together', () => {
    const r = reconcileRun(result, totals({ inputTokens: 10, outputTokens: 20, costUsd: 0.1 }));
    expect(r?.tokens).toBe(370);
    expect(r?.costUsd).toBe(0.1);
  });

  it('falls back to the OTel cost when the result carried none, and says so', () => {
    expect(reconcileRun({ ...result, costUsd: null }, totals({ costUsd: 0.05 }))).toMatchObject({
      tokens: 370,
      costUsd: 0.05,
      costSource: 'otel',
      otelCostUsd: 0.05,
    });
  });

  it('with no cost on the result, compares tokens instead', () => {
    const noCost = { ...result, costUsd: null };
    expect(reconcileRun(noCost, totals({ inputTokens: 10, outputTokens: 20, cacheReadTokens: 300, cacheWriteTokens: 40, costUsd: 0.05 }))?.reconciliation).toBe('match');
    expect(reconcileRun(noCost, totals({ inputTokens: 10, costUsd: 0.05 }))?.reconciliation).toBe('mismatch');
  });

  it('result_only and otel_only', () => {
    expect(reconcileRun(result, null)).toMatchObject({ reconciliation: 'result_only', costUsd: 0.1, costSource: 'result', otelCostUsd: null });
    expect(reconcileRun({ ...result, costUsd: null }, null)).toMatchObject({ costUsd: null, costSource: null });
    expect(reconcileRun(null, totals({ inputTokens: 5, outputTokens: 1, costUsd: 0.02 }))).toMatchObject({
      reconciliation: 'otel_only',
      tokens: 6,
      costUsd: 0.02,
      costSource: 'otel',
      otelCostUsd: 0.02,
    });
    expect(reconcileRun(null, null)).toBeNull();
  });
});

describe('local days', () => {
  it('names the local day and gives its UTC bounds', () => {
    expect(localDay(new Date('2026-12-10T20:59:59.999Z'))).toBe('2026-12-10');
    expect(localDay(new Date('2026-12-10T21:00:00.000Z'))).toBe('2026-12-11');
    expect(localDayBounds('2026-12-11')).toEqual({ start: '2026-12-10T21:00:00.000Z', end: '2026-12-11T21:00:00.000Z' });
    expect(() => localDayBounds('11/12/2026')).toThrow();
  });
});

describe('UsageLedger rollup', () => {
  it('rolls a day up from result rows, per engine, model and purpose', () => {
    usage({ runId: run('r1'), input: 2, output: 15, cacheRead: 649, cacheWrite: 2419, cost: 0.0005 });
    usage({ runId: run('r2'), input: 3, output: 5, cost: 0.0002 });
    usage({ purpose: 'background', model: 'haiku', input: 120, output: 8, cost: 0.001 });
    ledger.rollupDay('2026-12-11');
    expect(daily()).toEqual([
      {
        day: '2026-12-11',
        bot_id: '',
        engine: 'claude',
        model: 'haiku',
        purpose: 'background',
        runs: 1,
        input_tokens: 120,
        output_tokens: 8,
        cache_read_tokens: 0,
        cache_write_tokens: 0,
        cost_usd: 0.001,
        otel_cost_runs: 0,
        estimated_cost_runs: 0,
        unknown_cost_runs: 0,
        list_price_usd: 0,
        list_priced_runs: 0,
      },
      {
        day: '2026-12-11',
        bot_id: '',
        engine: 'claude',
        model: '',
        purpose: 'foreground',
        runs: 2,
        input_tokens: 5,
        output_tokens: 20,
        cache_read_tokens: 649,
        cache_write_tokens: 2419,
        cost_usd: 0.0007,
        otel_cost_runs: 0,
        estimated_cost_runs: 0,
        unknown_cost_runs: 0,
        list_price_usd: 0,
        list_priced_runs: 0,
      },
    ]);
  });

  it('counts a run once when both result and OTel rows exist (no double counting)', () => {
    run('r1');
    usage({ runId: 'r1', input: 10, output: 20, cost: 0.1 });
    usage({ runId: 'r1', source: 'otel', input: 10, output: 20, cost: 0.101, model: 'claude-sonnet-4-5' });
    ledger.rollupDay('2026-12-11');
    expect(ledger.today()).toEqual({ tokens: 30, costUsd: 0.1, backgroundCostUsd: 0, capUsd: null, costEstimated: false, uncostedRuns: 0, planUnits: [] });
    expect(daily()).toHaveLength(1);
  });

  it('uses the OTel cost for a run whose result had none, and counts that run', () => {
    run('r1');
    usage({ runId: 'r1', input: 10, output: 20, cost: null });
    usage({ runId: 'r1', source: 'otel', input: 10, output: 20, cost: 0.05 });
    ledger.rollupDay('2026-12-11');
    expect(daily()[0]).toMatchObject({ input_tokens: 10, output_tokens: 20, cost_usd: 0.05, otel_cost_runs: 1 });
  });

  it('counts an OTel-only run (no result reached us) from OTel', () => {
    usage({ runId: run('r1', undefined, 'cancelled'), source: 'otel', input: 7, output: 3, cost: 0.02 });
    ledger.rollupDay('2026-12-11');
    expect(ledger.today()).toMatchObject({ tokens: 10, costUsd: 0.02 });
  });

  it('never counts OTel rows with no run: they cannot be reconciled', () => {
    usage({ source: 'otel', input: 100, cost: 1 });
    ledger.rollupDay('2026-12-11');
    expect(daily()).toEqual([]);
  });

  it('keeps background spend on its own line', () => {
    usage({ runId: run('r1'), input: 10, cost: 0.2 });
    usage({ purpose: 'background', input: 120, output: 8, cost: 0.003 });
    usage({ purpose: 'background', input: 100, output: 6, cost: null });
    ledger.rollupDay('2026-12-11');
    expect(ledger.today()).toEqual({ tokens: 244, costUsd: 0.203, backgroundCostUsd: 0.003, capUsd: null, costEstimated: false, uncostedRuns: 1, planUnits: [] });
    expect(daily().map((d) => [d['purpose'], d['runs']])).toEqual([
      ['background', 2],
      ['foreground', 1],
    ]);
  });

  it('is idempotent: rolling a day up again gives the same rows', () => {
    usage({ runId: run('r1'), input: 10, output: 1, cost: 0.1 });
    usage({ runId: 'r1', source: 'otel', input: 10, cost: 0.1 });
    usage({ purpose: 'background', input: 5, cost: 0.001 });
    ledger.rollupDay('2026-12-11');
    const first = daily();
    ledger.rollupDay('2026-12-11');
    ledger.rollupDay('2026-12-11');
    expect(daily()).toEqual(first);
    expect(ledger.today()).toEqual({ tokens: 16, costUsd: 0.101, backgroundCostUsd: 0.001, capUsd: null, costEstimated: false, uncostedRuns: 0, planUnits: [] });
  });

  it('drops a day row that no longer has usage', () => {
    usage({ runId: run('r1'), input: 10 });
    ledger.rollupDay('2026-12-11');
    db.exec('DELETE FROM usage_event');
    ledger.rollupDay('2026-12-11');
    expect(daily()).toEqual([]);
  });

  it('rolls up in one transaction: a failing write leaves the old rows', () => {
    usage({ runId: run('r1'), input: 10, cost: 0.1 });
    ledger.rollupDay('2026-12-11');
    const before = daily();
    usage({ runId: run('r2'), input: 5, cost: 0.1 });
    db.exec(`CREATE TRIGGER boom BEFORE INSERT ON usage_daily BEGIN SELECT RAISE(ABORT, 'boom'); END;`);
    expect(() => ledger.rollupDay('2026-12-11')).toThrow();
    expect(daily()).toEqual(before);
    expect(db.isTransaction).toBe(false);
  });

  it('runChanged rolls up the run day again when OTel arrives late', () => {
    run('r1');
    usage({ runId: 'r1', input: 10, cost: null });
    ledger.runChanged('r1');
    expect(ledger.today().costUsd).toBe(0);
    usage({ runId: 'r1', source: 'otel', input: 10, cost: 0.04, at: '2026-12-11T09:00:00.000Z' });
    ledger.runChanged('r1');
    expect(ledger.today().costUsd).toBe(0.04);
  });

  it('runChanged(null) rolls today up (background rows have no run)', () => {
    usage({ purpose: 'background', input: 5, cost: 0.001, at: NOW.toISOString() });
    ledger.runChanged(null);
    expect(ledger.today().backgroundCostUsd).toBe(0.001);
  });

  it("puts a run on its local start day, even when its rows land after midnight", () => {
    // 23:59 local on the 10th; its result arrives at 00:01 on the 11th.
    usage({ runId: run('late', '2026-12-10T20:59:00.000Z'), input: 1, cost: 0.01, at: '2026-12-10T21:01:00.000Z' });
    // 00:00 local on the 11th.
    usage({ runId: run('early', '2026-12-10T21:00:00.000Z'), input: 2, cost: 0.02, at: '2026-12-10T21:00:05.000Z' });
    // A background job at 00:30 local on the 11th, and one at 23:30 on the 10th.
    usage({ purpose: 'background', input: 4, cost: 0.004, at: '2026-12-10T21:30:00.000Z' });
    usage({ purpose: 'background', input: 8, cost: 0.008, at: '2026-12-10T20:30:00.000Z' });
    ledger.runChanged('late');
    ledger.runChanged('early');
    expect(ledger.daily(2)).toEqual([
      {
        day: '2026-12-10',
        tokens: 9,
        inputTokens: 9,
        outputTokens: 0,
        cacheReadTokens: 0,
        cacheWriteTokens: 0,
        costUsd: 0.018,
        backgroundCostUsd: 0.008,
        runs: 2,
        costEstimated: false,
        uncostedRuns: 0,
      },
      {
        day: '2026-12-11',
        tokens: 6,
        inputTokens: 6,
        outputTokens: 0,
        cacheReadTokens: 0,
        cacheWriteTokens: 0,
        costUsd: 0.024,
        backgroundCostUsd: 0.004,
        runs: 2,
        costEstimated: false,
        uncostedRuns: 0,
      },
    ]);
  });
});

describe('UsageLedger queries', () => {
  it('today reports the cap it is given', () => {
    expect(ledger.today()).toEqual({ tokens: 0, costUsd: 0, backgroundCostUsd: 0, capUsd: null, costEstimated: false, uncostedRuns: 0, planUnits: [] });
    const capped = new UsageLedger({ db, now: () => NOW, capUsd: () => 2 });
    expect(capped.today().capUsd).toBe(2);
  });

  it('daily returns N local days, oldest first, with zeros for days without usage', () => {
    usage({ runId: run('r1'), input: 3, output: 4, cost: 0.5 });
    ledger.runChanged('r1');
    const days = ledger.daily(3);
    expect(days.map((d) => d.day)).toEqual(['2026-12-09', '2026-12-10', '2026-12-11']);
    expect(days[0]).toMatchObject({ tokens: 0, costUsd: 0, runs: 0 });
    expect(days[2]).toMatchObject({ tokens: 7, costUsd: 0.5, runs: 1 });
    expect(ledger.daily(90)).toHaveLength(90);
    expect(() => ledger.daily(0)).toThrow(RangeError);
    expect(() => ledger.daily(91)).toThrow(RangeError);
  });

  it('runs lists the thread runs with usage, oldest first, each reconciled', () => {
    run('a', '2026-12-11T08:00:00.000Z');
    usage({ runId: 'a', input: 10, output: 20, cacheRead: 300, cacheWrite: 40, cost: 0.1 });
    usage({ runId: 'a', source: 'otel', input: 10, output: 20, cost: 0.1015 });
    run('b', '2026-12-11T08:01:00.000Z');
    usage({ runId: 'b', input: 1, cost: 0.1 });
    usage({ runId: 'b', source: 'otel', input: 1, cost: 0.2 });
    run('c', '2026-12-11T08:02:00.000Z', 'cancelled');
    usage({ runId: 'c', source: 'otel', input: 4, cost: 0.01 });
    run('d', '2026-12-11T08:03:00.000Z');
    usage({ runId: 'd', input: 2, cost: 0.03 });
    // No usage at all: not listed.
    run('e', '2026-12-11T08:04:00.000Z', 'error');
    db.prepare("INSERT INTO thread (id, title, created_at, updated_at) VALUES ('other', 'y', 'a', 'a')").run();
    usage({ runId: run('f', undefined, 'done', 'other'), input: 9 });

    const rows = ledger.runs(THREAD);
    expect(rows.map((r) => [r.runId, r.reconciliation, r.costSource])).toEqual([
      ['a', 'match', 'result'],
      ['b', 'mismatch', 'result'],
      ['c', 'otel_only', 'otel'],
      ['d', 'result_only', 'result'],
    ]);
    expect(rows[0]).toEqual({
      runId: 'a',
      startedAt: '2026-12-11T08:00:00.000Z',
      endedAt: '2026-12-11T08:00:00.000Z',
      status: 'done',
      engine: 'claude',
      model: null,
      purpose: 'foreground',
      botId: null,
      inputTokens: 10,
      outputTokens: 20,
      cacheReadTokens: 300,
      cacheWriteTokens: 40,
      tokens: 370,
      costUsd: 0.1,
      costSource: 'result',
      otelCostUsd: 0.1015,
      reconciliation: 'match',
      costStatus: 'reported',
      planUnits: [],
    });
    expect(ledger.runs('unknown')).toEqual([]);
  });

  it("runs names each run's own bot, so a room thread's members stay apart (P2-Q1)", () => {
    const at = '2026-12-11T08:00:00.000Z';
    for (const [id, name] of [
      ['b1', 'General'],
      ['b2', 'Researcher'],
    ]) {
      db.prepare(
        "INSERT INTO bot (id, name, avatar, role_prompt, engine, approval_level, created_at, updated_at) VALUES (?, ?, 'sky', '', 'claude', 'ask_risky', ?, ?)",
      ).run(id ?? '', name ?? '', at, at);
    }
    for (const [runId, botId, cost] of [
      ['m1', 'b1', 0.02],
      ['m2', 'b2', 0.03],
    ] as const) {
      run(runId, at);
      db.prepare('UPDATE run SET bot_id = ? WHERE id = ?').run(botId, runId);
      usage({ runId, input: 1, cost });
    }
    expect(ledger.runs(THREAD).map((r) => [r.runId, r.botId, r.costUsd])).toEqual([
      ['m1', 'b1', 0.02],
      ['m2', 'b2', 0.03],
    ]);
  });

  it('refreshOnStart rebuilds every day when the rollup is empty, then only today and yesterday', () => {
    usage({ runId: run('old', '2026-12-01T08:00:00.000Z'), input: 1, cost: 0.01 });
    usage({ runId: run('now'), input: 2, cost: 0.02 });
    ledger.refreshOnStart();
    expect(daily().map((d) => d['day'])).toEqual(['2026-12-01', '2026-12-11']);
    // A row slipped in for an old day while the app was closed is not rebuilt on later starts...
    usage({ runId: 'old', source: 'otel', input: 1, cost: 0.5 });
    db.prepare("UPDATE usage_event SET cost_usd = NULL WHERE run_id = 'old' AND source = 'result'").run();
    ledger.refreshOnStart();
    expect(daily()[0]).toMatchObject({ cost_usd: 0.01 });
    // ...but today's are.
    usage({ purpose: 'background', input: 1, cost: 0.001, at: NOW.toISOString() });
    ledger.refreshOnStart();
    expect(ledger.today().backgroundCostUsd).toBe(0.001);
  });
});
