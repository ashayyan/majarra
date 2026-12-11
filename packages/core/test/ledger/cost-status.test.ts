/**
 * P3-B11: each run's cost carries how far it can be trusted (reported, estimated, unknown), a run
 * with no cost is never counted as $0, and plan units are summed per run and per engine and day.
 */
process.env.TZ = 'Asia/Riyadh';

import type { DatabaseSync } from 'node:sqlite';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { UsageLedger, reconcileRun, type UsageTotals } from '../../src/ledger/usage-ledger.js';
import { MIGRATIONS, currentVersion, migrateDown, openDatabase, runMigrations } from '../../src/store/index.js';

afterAll(() => {
  delete process.env.TZ;
});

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

function run(id: string, engine = 'claude'): string {
  db.prepare("INSERT INTO run (id, thread_id, engine, status, started_at, ended_at) VALUES (?, ?, ?, 'done', ?, ?)").run(
    id,
    THREAD,
    engine,
    '2026-12-11T08:00:00.000Z',
    '2026-12-11T08:00:00.000Z',
  );
  return id;
}

interface Row {
  runId?: string | null;
  engine?: string;
  source?: 'result' | 'otel';
  input?: number;
  cost?: number | null;
  estimated?: 0 | 1;
  unit?: string | null;
  units?: number | null;
  purpose?: 'foreground' | 'background';
}

function usage(row: Row): void {
  n += 1;
  db.prepare(
    `INSERT INTO usage_event (id, run_id, engine, source, input_tokens, cost_usd, created_at, purpose,
       cost_estimated, plan_unit, plan_units)
     VALUES (?, ?, ?, ?, ?, ?, '2026-12-11T08:00:01.000Z', ?, ?, ?, ?)`,
  ).run(
    `u${n}`,
    row.runId ?? null,
    row.engine ?? 'claude',
    row.source ?? 'result',
    row.input ?? 1,
    row.cost === undefined ? 0.1 : row.cost,
    row.purpose ?? 'foreground',
    row.estimated ?? 0,
    row.unit ?? null,
    row.units ?? null,
  );
}

const totals = (t: Partial<UsageTotals>): UsageTotals => ({
  inputTokens: 1,
  outputTokens: 0,
  cacheReadTokens: 0,
  cacheWriteTokens: 0,
  costUsd: null,
  ...t,
});

describe('migration 20: cost status', () => {
  it('is registered after the catalogue, and goes up and down cleanly', () => {
    const i = MIGRATIONS.findIndex((m) => m.name === 'cost-status');
    expect(MIGRATIONS[i]?.version).toBe(20);
    expect(MIGRATIONS[i - 1]?.name).toBe('catalogue');
    const fresh = openDatabase(':memory:');
    runMigrations(fresh);
    migrateDown(fresh, 19);
    const cols = (fresh.prepare('PRAGMA table_info(usage_event)').all() as { name: string }[]).map((c) => c.name);
    expect(cols).not.toContain('plan_unit');
    runMigrations(fresh);
    expect(currentVersion(fresh)).toBe(MIGRATIONS.at(-1)?.version);
    fresh.close();
  });

  it('refuses a unit it does not know, units without a unit, and a negative amount', () => {
    expect(() => usage({ unit: 'tokens', units: 1 })).toThrow();
    expect(() => usage({ unit: null, units: 1 })).toThrow();
    expect(() => usage({ unit: 'acu', units: -1 })).toThrow();
    expect(() => usage({ estimated: 2 as 1 })).toThrow();
    expect(() => usage({ unit: 'acu', units: 0.5 })).not.toThrow();
  });
});

describe('reconcileRun cost status', () => {
  it('is reported for the engine bill, estimated for OTel or a marked estimate, unknown with no cost', () => {
    expect(reconcileRun(totals({ costUsd: 0.1 }), null)?.costStatus).toBe('reported');
    expect(reconcileRun(totals({ costUsd: 0.1, costEstimated: true }), null)?.costStatus).toBe('estimated');
    expect(reconcileRun(totals({ costUsd: null }), totals({ costUsd: 0.2 }))?.costStatus).toBe('estimated');
    expect(reconcileRun(null, totals({ costUsd: 0.2 }))?.costStatus).toBe('estimated');
    const none = reconcileRun(totals({ costUsd: null }), null);
    expect(none?.costStatus).toBe('unknown');
    expect(none?.costUsd).toBeNull();
  });

  it('keeps the bill reported when OTel also sent a figure', () => {
    expect(reconcileRun(totals({ costUsd: 0.1 }), totals({ costUsd: 0.1 }))?.costStatus).toBe('reported');
  });
});

describe('UsageLedger cost status and plan units', () => {
  it('marks each run, and never counts a run with no cost as $0', () => {
    usage({ runId: run('billed'), cost: 0.25 });
    usage({ runId: run('guessed'), cost: 0.1, estimated: 1 });
    usage({ runId: run('codex', 'codex'), cost: null, input: 500 });
    ledger.rollupDay('2026-12-11');

    const runs = ledger.runs(THREAD);
    expect(runs.map((r) => [r.runId, r.costStatus, r.costUsd])).toEqual([
      ['billed', 'reported', 0.25],
      ['guessed', 'estimated', 0.1],
      ['codex', 'unknown', null],
    ]);
    const today = ledger.today();
    expect(today.costUsd).toBe(0.35);
    expect(today.costEstimated).toBe(true);
    expect(today.uncostedRuns).toBe(1);
    expect(ledger.daily(1)[0]).toMatchObject({ costEstimated: true, uncostedRuns: 1, runs: 3 });
  });

  it('a mark on a row with no cost does not make the run an estimate', () => {
    usage({ runId: run('a'), cost: 0.2 });
    usage({ runId: 'a', cost: null, estimated: 1 });
    expect(ledger.runs(THREAD)[0]?.costStatus).toBe('reported');
  });

  it('sums plan units per run and per engine, and leaves OTel rows out', () => {
    usage({ runId: run('cp1', 'copilot'), cost: null, unit: 'premium_request', units: 1 });
    usage({ runId: 'cp1', cost: null, unit: 'premium_request', units: 2 });
    usage({ runId: run('cp2', 'copilot'), cost: null, unit: 'premium_request', units: 0.33 });
    usage({ runId: run('dv', 'devin'), cost: null, unit: 'acu', units: 1.5 });
    usage({ runId: 'dv', cost: null, unit: 'credit', units: 4 });
    usage({ runId: 'dv', source: 'otel', cost: null, unit: 'acu', units: 99 });
    usage({ engine: 'devin', purpose: 'background', cost: null, unit: 'acu', units: 0.5 });
    ledger.rollupDay('2026-12-11');

    const byRun = Object.fromEntries(ledger.runs(THREAD).map((r) => [r.runId, r.planUnits]));
    expect(byRun).toEqual({
      cp1: [{ unit: 'premium_request', amount: 3 }],
      cp2: [{ unit: 'premium_request', amount: 0.33 }],
      dv: [
        { unit: 'acu', amount: 1.5 },
        { unit: 'credit', amount: 4 },
      ],
    });
    expect(ledger.today().planUnits).toEqual([
      { engine: 'copilot', unit: 'premium_request', amount: 3.33 },
      { engine: 'devin', unit: 'acu', amount: 2 },
      { engine: 'devin', unit: 'credit', amount: 4 },
    ]);
    // None of those runs reported dollars: each is unknown, never $0.
    expect(ledger.today()).toMatchObject({ costUsd: 0, uncostedRuns: 4 });
  });

  it('rebuilds a day of plan units without doubling them', () => {
    usage({ runId: run('cp', 'copilot'), cost: null, unit: 'premium_request', units: 1 });
    ledger.rollupDay('2026-12-11');
    ledger.rollupDay('2026-12-11');
    expect(ledger.today().planUnits).toEqual([{ engine: 'copilot', unit: 'premium_request', amount: 1 }]);
  });
});
