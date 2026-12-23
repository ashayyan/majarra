/**
 * P9-F1: cache share per thread over a range of local days, from each run's reconciled usage.
 * Runs in Asia/Riyadh like the ledger's own tests.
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
const A = '6f1c2a4e-8b3d-4c5e-9f7a-1b2c3d4e5f60';
const B = '7f1c2a4e-8b3d-4c5e-9f7a-1b2c3d4e5f61';
const C = '8f1c2a4e-8b3d-4c5e-9f7a-1b2c3d4e5f62';

let db: DatabaseSync;
let ledger: UsageLedger;
let n = 0;

beforeEach(() => {
  db = openDatabase(':memory:');
  runMigrations(db);
  const titles: readonly (readonly [string, string])[] = [
    [A, 'Report'],
    [B, 'Budget'],
    [C, 'Idle'],
  ];
  for (const [id, title] of titles) {
    db.prepare("INSERT INTO thread (id, title, created_at, updated_at) VALUES (?, ?, 'a', 'a')").run(id, title);
  }
  ledger = new UsageLedger({ db, now: () => NOW });
});

interface Spend {
  input: number;
  output?: number;
  cacheRead?: number;
  cacheWrite?: number;
  source?: 'result' | 'otel';
}

/** A finished run in `thread` started at `at`, with one usage row per spend. */
function run(thread: string, at: string, ...rows: Spend[]): void {
  n += 1;
  const runId = `r${n}`;
  db.prepare("INSERT INTO run (id, thread_id, engine, status, started_at, ended_at) VALUES (?, ?, 'claude', 'done', ?, ?)").run(
    runId,
    thread,
    at,
    at,
  );
  for (const [i, s] of rows.entries()) {
    db.prepare(
      `INSERT INTO usage_event (id, run_id, engine, model, source, input_tokens, output_tokens, cache_read_tokens,
         cache_write_tokens, cost_usd, created_at, purpose)
       VALUES (?, ?, 'claude', NULL, ?, ?, ?, ?, ?, NULL, ?, 'foreground')`,
    ).run(`u${n}-${i}`, runId, s.source ?? 'result', s.input, s.output ?? 0, s.cacheRead ?? 0, s.cacheWrite ?? 0, at);
  }
  ledger.runChanged(runId);
}

describe('cache share per thread (P9-F1)', () => {
  it('sums each thread over the days asked for, most tokens first, with its title and cache share', () => {
    run(A, '2026-12-11T08:00:00.000Z', { input: 100, output: 50, cacheRead: 300, cacheWrite: 100 });
    run(A, '2026-12-10T08:00:00.000Z', { input: 100, cacheRead: 300, cacheWrite: 100 });
    run(B, '2026-12-11T08:00:00.000Z', { input: 2000, output: 10 });
    // Outside a 2-day window.
    run(C, '2026-12-08T08:00:00.000Z', { input: 9000, cacheRead: 9000 });

    const threads = ledger.threads(2);
    expect(threads).toEqual([
      { threadId: B, title: 'Budget', runs: 1, tokens: 2010, inputTokens: 2000, cacheReadTokens: 0, cacheWriteTokens: 0, cacheShare: 0 },
      { threadId: A, title: 'Report', runs: 2, tokens: 1050, inputTokens: 200, cacheReadTokens: 600, cacheWriteTokens: 200, cacheShare: 0.6 },
    ]);
    expect(ledger.threads(7).map((t) => t.threadId)).toEqual([C, B, A]);
    expect(() => ledger.threads(0)).toThrow(RangeError);
    expect(() => ledger.threads(91)).toThrow(RangeError);
  });

  it("counts a run's result numbers, never its OTel copy on top", () => {
    run(A, '2026-12-11T08:00:00.000Z', { input: 100, cacheRead: 100 }, { input: 100, cacheRead: 100, source: 'otel' });
    expect(ledger.threads(1)).toEqual([
      { threadId: A, title: 'Report', runs: 1, tokens: 200, inputTokens: 100, cacheReadTokens: 100, cacheWriteTokens: 0, cacheShare: 0.5 },
    ]);
  });

  it('adds up to the daily totals for runs in a thread, and shows a null share with no input at all', () => {
    run(A, '2026-12-11T08:00:00.000Z', { input: 0, output: 40 });
    run(B, '2026-12-09T08:00:00.000Z', { input: 30, cacheRead: 70 });
    const threads = ledger.threads(14);
    expect(threads.find((t) => t.threadId === A)?.cacheShare).toBeNull();
    const sum = (xs: number[]) => xs.reduce((a, b) => a + b, 0);
    expect(sum(threads.map((t) => t.tokens))).toBe(sum(ledger.daily(14).map((d) => d.tokens)));
  });

  it('lists at most 20 threads', () => {
    for (let i = 0; i < 25; i += 1) {
      const id = `00000000-0000-4000-8000-${String(i).padStart(12, '0')}`;
      db.prepare("INSERT INTO thread (id, title, created_at, updated_at) VALUES (?, 't', 'a', 'a')").run(id);
      run(id, '2026-12-11T08:00:00.000Z', { input: 10 + i });
    }
    const threads = ledger.threads(1);
    expect(threads).toHaveLength(20);
    expect(threads[0]?.inputTokens).toBe(34);
  });
});
