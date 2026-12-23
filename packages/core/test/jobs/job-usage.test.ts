/**
 * P11-F4: the job view tells what the job's runs used: tokens in and out, and time working.
 * Each run counts its result (or api) rows, else its OTel rows, the same choice as its cost.
 */
import type { DatabaseSync } from 'node:sqlite';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { JobStore } from '../../src/jobs/job-store.js';
import { ThreadStore, openDatabase, runMigrations } from '../../src/store/index.js';

let db: DatabaseSync;
let threadId: string;
let clock: Date;
let store: JobStore;
let ids = 0;

beforeEach(() => {
  db = openDatabase(':memory:');
  runMigrations(db);
  threadId = new ThreadStore(db).create({ title: 'job' }).id;
  clock = new Date('2026-12-11T10:00:00.000Z');
  store = new JobStore(db, { now: () => clock });
});
afterEach(() => db.close());

function addRun(jobId: string, started: string, ended: string | null): string {
  const id = `run-${String(++ids)}`;
  db.prepare(`INSERT INTO run (id, thread_id, engine, status, started_at, ended_at) VALUES (?, ?, 'fake', ?, ?, ?)`).run(
    id,
    threadId,
    ended === null ? 'running' : 'done',
    started,
    ended,
  );
  store.linkRun(jobId, id, null);
  return id;
}

function addUsage(runId: string, source: 'result' | 'otel' | 'api', input: number, output: number, costUsd: number | null = null): void {
  db.prepare(
    `INSERT INTO usage_event (id, run_id, engine, source, input_tokens, output_tokens, cost_usd, created_at) VALUES (?, ?, 'fake', ?, ?, ?, ?, ?)`,
  ).run(`u-${String(++ids)}`, runId, source, input, output, costUsd, clock.toISOString());
}

describe('job usage (P11-F4)', () => {
  it('is all zero before any run', () => {
    const job = store.create({ threadId, goal: 'Plan a trip' });
    expect(store.get(job.id)?.usage).toEqual({ inputTokens: 0, outputTokens: 0, workMs: 0, runs: 0 });
  });

  it('adds up tokens and time across runs, counting each run once', () => {
    const job = store.create({ threadId, goal: 'Plan a trip' });
    const a = addRun(job.id, '2026-12-11T09:00:00.000Z', '2026-12-11T09:00:04.000Z');
    addUsage(a, 'result', 1000, 200);
    addUsage(a, 'otel', 999, 199); // the same run seen twice: the result rows win
    const b = addRun(job.id, '2026-12-11T09:01:00.000Z', '2026-12-11T09:01:06.500Z');
    addUsage(b, 'otel', 300, 50); // only OTel: it counts
    addUsage(b, 'otel', 20, 5);
    const c = addRun(job.id, '2026-12-11T09:02:00.000Z', '2026-12-11T09:02:01.000Z');
    addUsage(c, 'api', 7, 3);
    expect(store.get(job.id)?.usage).toEqual({ inputTokens: 1327, outputTokens: 258, workMs: 11_500, runs: 3 });
  });

  it('counts a run still going up to now, and never a negative time', () => {
    const job = store.create({ threadId, goal: 'Plan a trip' });
    addRun(job.id, '2026-12-11T09:59:58.000Z', null);
    addRun(job.id, '2026-12-11T09:00:05.000Z', '2026-12-11T09:00:01.000Z'); // a clock that went back
    expect(store.get(job.id)?.usage).toMatchObject({ workMs: 2000, runs: 2 });
    clock = new Date('2026-12-11T10:00:03.000Z');
    expect(store.get(job.id)?.usage.workMs).toBe(5000);
  });

  it("leaves out another job's runs", () => {
    const job = store.create({ threadId, goal: 'Plan a trip' });
    const otherThread = new ThreadStore(db).create({ title: 'other' }).id;
    const other = store.create({ threadId: otherThread, goal: 'Something else' });
    addUsage(addRun(other.id, '2026-12-11T09:00:00.000Z', '2026-12-11T09:00:09.000Z'), 'result', 50, 50);
    expect(store.get(job.id)?.usage).toEqual({ inputTokens: 0, outputTokens: 0, workMs: 0, runs: 0 });
    expect(store.get(other.id)?.usage).toEqual({ inputTokens: 50, outputTokens: 50, workMs: 9000, runs: 1 });
  });

  it('marks the spend as an estimate while any run counts only its OTel cost', () => {
    const job = store.create({ threadId, goal: 'Plan a trip' });
    expect(store.get(job.id)).toMatchObject({ spentUsd: 0, spentEstimated: false });
    const a = addRun(job.id, '2026-12-11T09:00:00.000Z', '2026-12-11T09:00:04.000Z');
    addUsage(a, 'result', 10, 5, 0.03);
    addUsage(a, 'otel', 10, 5, 0.05); // the result wins, so this run is the bill
    expect(store.get(job.id)).toMatchObject({ spentUsd: 0.03, spentEstimated: false });
    const b = addRun(job.id, '2026-12-11T09:01:00.000Z', null);
    addUsage(b, 'otel', 10, 5, 0.01); // stopped before a priced result
    expect(store.get(job.id)).toMatchObject({ spentUsd: 0.04, spentEstimated: true });
    addUsage(b, 'result', 10, 5, 0.02);
    expect(store.get(job.id)).toMatchObject({ spentUsd: 0.05, spentEstimated: false });
  });

  it("a team's step counts each role's run and its helpers once, not the chat's own run beside them", () => {
    const job = store.create({ threadId, goal: 'Plan a trip' });
    const step = addRun(job.id, '2026-12-11T09:00:00.000Z', '2026-12-11T09:00:20.000Z');
    const insertRun = (thread: string, seconds: number, cost: number): string => {
      const id = `run-${String(++ids)}`;
      db.prepare("INSERT INTO run (id, thread_id, engine, status, started_at, ended_at) VALUES (?, ?, 'fake', 'done', ?, ?)").run(
        id,
        thread,
        '2026-12-11T09:00:00.000Z',
        `2026-12-11T09:00:0${String(seconds)}.000Z`,
      );
      addUsage(id, 'result', 100, 10, cost);
      return id;
    };
    const chats = new ThreadStore(db);
    const [planner, builder, part, deeper] = ['Planner', 'Builder', 'Part', 'Deeper'].map((title) => chats.create({ title }).id) as [string, string, string, string];
    const at = clock.toISOString();
    db.prepare("INSERT INTO model_team_run (id, thread_id, run_id, status, started_at) VALUES ('x', ?, ?, 'done', ?)").run(threadId, step, at);
    const role = db.prepare(
      "INSERT INTO model_team_role_run (team_run_id, position, role_json, thread_id, estimate_json, status, state) VALUES ('x', ?, '{}', ?, '{}', 'done', 'done')",
    );
    role.run(0, planner);
    role.run(1, builder);
    const turn = db.prepare("INSERT INTO model_team_turn (run_id, team_run_id, position) VALUES (?, 'x', ?)");
    turn.run(insertRun(planner, 1, 0.1), 0);
    const building = insertRun(builder, 2, 0.2);
    turn.run(building, 1);
    turn.run(insertRun(builder, 3, 0.4), 1);
    // Something the person said in the role's chat later is not the job's.
    insertRun(builder, 9, 5);
    const delegate = db.prepare(
      "INSERT INTO delegate_task (id, parent_thread_id, child_thread_id, run_id, parent_run_id, title, status, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, 'done', ?, ?)",
    );
    delegate.run('d1', builder, part, insertRun(part, 4, 0.8), building, 'Part', at, at);
    delegate.run('d2', part, deeper, insertRun(deeper, 5, 1.6), null, 'Deeper', at, at);

    const got = store.get(job.id);
    expect(got?.spentUsd).toBe(3.1);
    expect(got?.usage).toEqual({ inputTokens: 500, outputTokens: 50, workMs: 15_000, runs: 5 });
    expect(got?.helpers.map((h) => [h.title, h.depth, h.costUsd])).toEqual([
      ['Part', 1, 0.8],
      ['Deeper', 2, 1.6],
    ]);
  });
});
