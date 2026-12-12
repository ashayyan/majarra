/**
 * P5-F1: the usage dashboard's series. Tokens and cost are daily()'s own; the cache share is cache
 * read over all input tokens; failed runs come from the run table, bucketed by the local day the
 * run started on. Runs in Asia/Riyadh like the ledger's other tests.
 */
process.env.TZ = 'Asia/Riyadh';

import type { DatabaseSync } from 'node:sqlite';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { UsageLedger } from '../../src/ledger/usage-ledger.js';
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

type Status = 'done' | 'error' | 'cancelled' | 'running';

/** A run started at `at`; with `usage`, one result row with those tokens and cost. */
function run(
  at: string,
  status: Status,
  usage?: { input: number; output: number; read: number; write: number; cost: number | null },
): string {
  n += 1;
  const runId = `r${n}`;
  db.prepare("INSERT INTO run (id, thread_id, engine, status, started_at, ended_at) VALUES (?, ?, 'claude', ?, ?, ?)").run(
    runId,
    THREAD,
    status,
    at,
    at,
  );
  if (usage) {
    db.prepare(
      `INSERT INTO usage_event (id, run_id, engine, model, source, input_tokens, output_tokens, cache_read_tokens,
         cache_write_tokens, cost_usd, created_at, purpose)
       VALUES (?, ?, 'claude', NULL, 'result', ?, ?, ?, ?, ?, ?, 'foreground')`,
    ).run(`u${n}`, runId, usage.input, usage.output, usage.read, usage.write, usage.cost, at);
    ledger.runChanged(runId);
  }
  return runId;
}

describe('usage series (P5-F1)', () => {
  it('lists every day of the range oldest first, with daily() figures and zeros on quiet days', () => {
    run('2026-12-11T08:00:00.000Z', 'done', { input: 100, output: 50, read: 300, write: 100, cost: 0.25 });
    run('2026-12-09T08:00:00.000Z', 'done', { input: 10, output: 5, read: 0, write: 0, cost: null });
    const series = ledger.series(3);
    expect(series.map((d) => d.day)).toEqual(['2026-12-09', '2026-12-10', '2026-12-11']);
    expect(series[2]).toEqual({
      day: '2026-12-11',
      tokens: 550,
      inputTokens: 100,
      outputTokens: 50,
      cacheReadTokens: 300,
      cacheWriteTokens: 100,
      costUsd: 0.25,
      costEstimated: false,
      uncostedRuns: 0,
      runs: 1,
      failedRuns: 0,
      // 300 read of 100 + 300 + 100 input tokens.
      cacheShare: 0.6,
    });
    expect(series[1]).toMatchObject({ tokens: 0, costUsd: 0, runs: 0, failedRuns: 0, cacheShare: null });
    expect(series[0]).toMatchObject({ tokens: 15, uncostedRuns: 1, cacheShare: 0 });
    const daily = ledger.daily(3);
    expect(series.map((d) => [d.tokens, d.costUsd, d.runs])).toEqual(daily.map((d) => [d.tokens, d.costUsd, d.runs]));
  });

  it('counts runs that ended in error on the local day they started, usage or not', () => {
    // 23:30 on the 10th in Riyadh is 20:30 UTC: the 10th, not the 11th.
    run('2026-12-10T20:30:00.000Z', 'error');
    // 00:30 on the 11th in Riyadh is 21:30 UTC on the 10th.
    run('2026-12-10T21:30:00.000Z', 'error', { input: 5, output: 1, read: 0, write: 0, cost: 0.01 });
    run('2026-12-11T09:00:00.000Z', 'error');
    run('2026-12-11T09:00:00.000Z', 'cancelled');
    run('2026-12-11T09:00:00.000Z', 'done');
    run('2026-12-11T09:00:00.000Z', 'running');
    // Before the range and after now: left out.
    run('2026-12-01T09:00:00.000Z', 'error');
    run('2026-12-12T09:00:00.000Z', 'error');
    const series = ledger.series(2);
    expect(series.map((d) => [d.day, d.failedRuns])).toEqual([
      ['2026-12-10', 1],
      ['2026-12-11', 2],
    ]);
  });

  it('takes 1 to 90 days, like daily()', () => {
    expect(ledger.series(1)).toHaveLength(1);
    expect(ledger.series(90)).toHaveLength(90);
    expect(() => ledger.series(0)).toThrow(RangeError);
    expect(() => ledger.series(91)).toThrow(RangeError);
    expect(() => ledger.series(1.5)).toThrow(RangeError);
  });

  it('searches indexes and never scans the rollup or the run table', () => {
    const insertRun = db.prepare(
      "INSERT INTO run (id, thread_id, engine, status, started_at) VALUES (?, ?, 'claude', ?, ?)",
    );
    const insertDay = db.prepare(
      "INSERT INTO usage_daily (day, bot_id, engine, model, purpose, runs, cost_usd) VALUES (?, ?, 'claude', 'm', 'foreground', 1, 0.01)",
    );
    db.exec('BEGIN');
    for (let i = 0; i < 20_000; i += 1) {
      const at = new Date(Date.UTC(2025, 0, 1) + i * 30 * 60_000).toISOString();
      insertRun.run(`bulk-${i}`, THREAD, i % 10 === 0 ? 'error' : 'done', at);
    }
    for (let d = 0; d < 365; d += 1) {
      const day = new Date(2026, 0, 1 + d);
      const key = `${day.getFullYear()}-${String(day.getMonth() + 1).padStart(2, '0')}-${String(day.getDate()).padStart(2, '0')}`;
      for (let b = 0; b < 4; b += 1) insertDay.run(key, `bot-${b}`);
    }
    db.exec('COMMIT');
    const plans = ledger.queryPlans().join('\n');
    expect(plans).not.toMatch(/SCAN (usage_daily|run)\b/);
    expect(plans).toMatch(/usage_daily/);
    expect(plans).toMatch(/run_started/);
    expect(ledger.series(90).at(-1)?.runs).toBe(4);
  });
});
