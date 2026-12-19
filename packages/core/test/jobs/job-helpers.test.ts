/**
 * P11-B11: the job view lists the helpers its own runs handed parts to, and counts their spend
 * and usage in the job's. Helpers started by other runs of the same chat are not the job's.
 */
import type { DatabaseSync } from 'node:sqlite';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { JobStore } from '../../src/jobs/job-store.js';
import { ThreadStore, openDatabase, runMigrations } from '../../src/store/index.js';
import { MIGRATIONS, migrateDown } from '../../src/store/migrations.js';

let db: DatabaseSync;
let threads: ThreadStore;
let threadId: string;
let store: JobStore;
let ids = 0;
const AT = '2026-12-11T10:00:00.000Z';

beforeEach(() => {
  db = openDatabase(':memory:');
  runMigrations(db);
  threads = new ThreadStore(db);
  threadId = threads.create({ title: 'job' }).id;
  store = new JobStore(db, { now: () => new Date(AT) });
});
afterEach(() => db.close());

function addRun(thread: string, started: string, ended: string | null): string {
  const id = `run-${String(++ids)}`;
  db.prepare(`INSERT INTO run (id, thread_id, engine, status, started_at, ended_at) VALUES (?, ?, 'fake', ?, ?, ?)`).run(
    id,
    thread,
    ended === null ? 'running' : 'done',
    started,
    ended,
  );
  return id;
}

function addCost(runId: string, source: 'result' | 'otel', costUsd: number, output = 10): void {
  db.prepare(
    `INSERT INTO usage_event (id, run_id, engine, source, input_tokens, output_tokens, cost_usd, created_at) VALUES (?, ?, 'fake', ?, 5, ?, ?, ?)`,
  ).run(`u-${String(++ids)}`, runId, source, output, costUsd, AT);
}

/** A helper's chat and row; its run when `ran` is given. */
function addHelper(parentRun: string | null, title: string, status: string, ran?: { cost: number; source?: 'result' | 'otel' }): string {
  const child = threads.create({ title: `${title} (helper)` }).id;
  const runId = ran === undefined ? null : addRun(child, '2026-12-11T09:00:00.000Z', '2026-12-11T09:00:02.000Z');
  if (runId !== null && ran !== undefined) addCost(runId, ran.source ?? 'result', ran.cost);
  db.prepare(
    `INSERT INTO delegate_task (id, parent_thread_id, child_thread_id, run_id, parent_run_id, title, status, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(`d-${String(++ids)}`, threadId, child, runId, parentRun, title, status, `2026-12-11T09:00:0${String(ids % 10)}.000Z`, AT);
  return child;
}

describe('job helpers (P11-B11)', () => {
  it('has none before any run hands out a part', () => {
    const job = store.create({ threadId, goal: 'Plan a trip' });
    expect(store.get(job.id)?.helpers).toEqual([]);
  });

  it("lists the helpers of the job's runs, oldest first, and counts what they spent and used", () => {
    const job = store.create({ threadId, goal: 'Plan a trip' });
    const own = addRun(threadId, '2026-12-11T09:00:00.000Z', '2026-12-11T09:00:04.000Z');
    store.linkRun(job.id, own, null);
    addCost(own, 'result', 0.1, 100);
    const a = addHelper(own, 'Compare flights', 'done', { cost: 0.02 });
    const b = addHelper(own, 'Find hotels', 'running', { cost: 0.01, source: 'otel' });
    const c = addHelper(own, 'Check visas', 'budget');
    // A helper another turn of the same chat started, outside the job.
    const other = addRun(threadId, '2026-12-11T08:00:00.000Z', '2026-12-11T08:00:01.000Z');
    addHelper(other, 'Unrelated', 'done', { cost: 5 });
    addHelper(null, 'From before the job ran', 'done', { cost: 5 });

    const got = store.get(job.id);
    expect(got?.helpers).toEqual([
      { title: 'Compare flights', status: 'done', threadId: a, costUsd: 0.02, step: null, depth: 1 },
      { title: 'Find hotels', status: 'running', threadId: b, costUsd: 0.01, step: null, depth: 1 },
      { title: 'Check visas', status: 'budget', threadId: c, costUsd: 0, step: null, depth: 1 },
    ]);
    // The job's own run plus the two helpers that ran; one of them only an estimate so far.
    expect(got).toMatchObject({ spentUsd: 0.13, spentEstimated: true });
    expect(got?.usage).toMatchObject({ outputTokens: 120, runs: 3, workMs: 8000 });
  });

  it("ties each helper to the step whose turn started it, and lists a helper's own helpers too (agents)", () => {
    const job = store.create({ threadId, goal: 'Do 1 to 3' });
    const planning = addRun(threadId, '2026-12-11T09:00:00.000Z', '2026-12-11T09:00:01.000Z');
    store.linkRun(job.id, planning, null);
    const step2 = addRun(threadId, '2026-12-11T09:01:00.000Z', '2026-12-11T09:01:01.000Z');
    store.linkRun(job.id, step2, 2);
    const early = addHelper(planning, 'Look around', 'done');
    const part = addHelper(step2, 'Part one', 'done', { cost: 0.02 });
    // The helper split its part once more: its own helper belongs to the same step, one level down.
    const nestedRun = addRun(part, '2026-12-11T09:02:00.000Z', '2026-12-11T09:02:01.000Z');
    addCost(nestedRun, 'result', 0.03);
    const grandchild = threads.create({ title: 'Part one, half (helper)' }).id;
    db.prepare(
      `INSERT INTO delegate_task (id, parent_thread_id, child_thread_id, run_id, parent_run_id, title, status, created_at, updated_at)
       VALUES ('nested', ?, ?, ?, NULL, 'Half of part one', 'done', '2026-12-11T09:02:00.000Z', ?)`,
    ).run(part, grandchild, nestedRun, AT);

    const got = store.get(job.id);
    expect(got?.helpers.map((h) => [h.title, h.step, h.depth])).toEqual(
      expect.arrayContaining([
        ['Look around', null, 1],
        ['Part one', 2, 1],
        ['Half of part one', 2, 2],
      ]),
    );
    expect(got?.helpers).toHaveLength(3);
    expect(got?.helpers.find((h) => h.title === 'Look around')?.threadId).toBe(early);
    // The nested helper's spend counts in the job's.
    expect(got?.spentUsd).toBe(0.05);
  });

  it('adds the migration that ties a helper to the run that asked, and takes it back', () => {
    const latest = MIGRATIONS.at(-1);
    expect(latest?.version).toBeGreaterThanOrEqual(26);
    const cols = (db.prepare('PRAGMA table_info(delegate_task)').all() as { name: string }[]).map((c) => c.name);
    expect(cols).toContain('parent_run_id');
    migrateDown(db, 25);
    const after = (db.prepare('PRAGMA table_info(delegate_task)').all() as { name: string }[]).map((c) => c.name);
    expect(after).not.toContain('parent_run_id');
    runMigrations(db);
    expect(store.get(store.create({ threadId, goal: 'Again' }).id)?.helpers).toEqual([]);
  });
});
