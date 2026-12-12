/**
 * P3-F1: runs and cost per engine and model, for the model picker's per-run cost. Read from the
 * same rollup as daily(), and a run that reported no cost is counted as a run but never as $0.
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

interface Spend {
  engine: string;
  model: string | null;
  at: string;
  cost: number | null;
  estimated?: boolean;
  purpose?: 'foreground' | 'background';
}

/** A finished run with one result row. */
function spend(s: Spend): void {
  n += 1;
  const runId = `r${n}`;
  db.prepare("INSERT INTO run (id, thread_id, engine, model, status, started_at, ended_at) VALUES (?, ?, ?, ?, 'done', ?, ?)").run(
    runId,
    THREAD,
    s.engine,
    s.model,
    s.at,
    s.at,
  );
  db.prepare(
    `INSERT INTO usage_event (id, run_id, engine, model, source, input_tokens, output_tokens, cache_read_tokens,
       cache_write_tokens, cost_usd, cost_estimated, created_at, purpose)
     VALUES (?, ?, ?, ?, 'result', 10, 2, 0, 0, ?, ?, ?, ?)`,
  ).run(`u${n}`, runId, s.engine, s.model, s.cost, s.estimated === true ? 1 : 0, s.at, s.purpose ?? 'foreground');
  ledger.runChanged(runId);
}

const TODAY = '2026-12-11T08:00:00.000Z';
const YESTERDAY = '2026-12-10T08:00:00.000Z';

describe('usage per engine and model (P3-F1)', () => {
  it('sums each engine and model over the days asked for, ordered by engine then model', () => {
    spend({ engine: 'openai', model: 'gpt-5-mini', at: TODAY, cost: 0.01, estimated: true });
    spend({ engine: 'openai', model: 'gpt-5-mini', at: YESTERDAY, cost: 0.03, estimated: true, purpose: 'background' });
    spend({ engine: 'openai', model: 'gpt-5', at: TODAY, cost: 0.2, estimated: true });
    spend({ engine: 'claude', model: 'claude-sonnet-4-5', at: TODAY, cost: 0.05 });
    // Outside a 2-day window.
    spend({ engine: 'claude', model: 'claude-sonnet-4-5', at: '2026-12-01T08:00:00.000Z', cost: 9 });

    expect(ledger.engines(2)).toEqual([
      { engine: 'claude', model: 'claude-sonnet-4-5', runs: 1, costedRuns: 1, costUsd: 0.05, costEstimated: false },
      { engine: 'openai', model: 'gpt-5', runs: 1, costedRuns: 1, costUsd: 0.2, costEstimated: true },
      { engine: 'openai', model: 'gpt-5-mini', runs: 2, costedRuns: 2, costUsd: 0.04, costEstimated: true },
    ]);
    expect(ledger.engines(30)[0]).toMatchObject({ engine: 'claude', runs: 2, costUsd: 9.05 });
    expect(() => ledger.engines(0)).toThrow(RangeError);
    expect(() => ledger.engines(91)).toThrow(RangeError);
  });

  it('counts a run with no cost as a run, never as $0', () => {
    spend({ engine: 'codex', model: 'gpt-5-codex', at: TODAY, cost: null });
    spend({ engine: 'codex', model: 'gpt-5-codex', at: YESTERDAY, cost: null });
    spend({ engine: 'claude', model: null, at: TODAY, cost: 0.1 });
    spend({ engine: 'claude', model: null, at: TODAY, cost: null });
    expect(ledger.engines(7)).toEqual([
      { engine: 'claude', model: '', runs: 2, costedRuns: 1, costUsd: 0.1, costEstimated: false },
      { engine: 'codex', model: 'gpt-5-codex', runs: 2, costedRuns: 0, costUsd: 0, costEstimated: false },
    ]);
  });

  it('adds up to the daily totals over the same days', () => {
    spend({ engine: 'openai', model: 'gpt-5-mini', at: TODAY, cost: 0.123456789, estimated: true });
    spend({ engine: 'claude', model: 'claude-opus-4-5', at: YESTERDAY, cost: 0.3 });
    spend({ engine: 'ollama', model: 'qwen3', at: YESTERDAY, cost: 0 });
    const engines = ledger.engines(14);
    const days = ledger.daily(14);
    const sum = (xs: number[]) => xs.reduce((a, b) => a + b, 0);
    expect(sum(engines.map((e) => e.runs))).toBe(sum(days.map((d) => d.runs)));
    expect(Math.round(sum(engines.map((e) => e.costUsd)) * 1e9)).toBe(Math.round(sum(days.map((d) => d.costUsd)) * 1e9));
  });

  it('lists nothing when nothing ran', () => {
    expect(ledger.engines(30)).toEqual([]);
  });
});
