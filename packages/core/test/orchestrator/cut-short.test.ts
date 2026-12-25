import { randomUUID } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { endCutShortRuns } from '../../src/orchestrator/cut-short.js';
import { ThreadStore } from '../../src/store/threads.js';
import { openDatabase, runMigrations } from '../../src/store/index.js';

const AT = (minute: number) => `2026-12-24T10:${String(minute).padStart(2, '0')}:00.000Z`;
let db: ReturnType<typeof openDatabase>;
let threads: ThreadStore;

beforeEach(() => {
  db = openDatabase(':memory:');
  runMigrations(db);
  threads = new ThreadStore(db);
});
afterEach(() => db.close());

function run(threadId: string, status: string, minute: number): string {
  const id = randomUUID();
  db.prepare("INSERT INTO run (id, thread_id, engine, status, started_at) VALUES (?, ?, 'claude', ?, ?)").run(id, threadId, status, AT(minute));
  return id;
}
const row = (id: string) => ({ ...(db.prepare('SELECT status, error_code, ended_at, stopped_by FROM run WHERE id = ?').get(id) as object) });

describe('runs the app left running when it stopped (2026-12-24)', () => {
  it('end at their last sign of life, and the log of the chat says so', () => {
    const chat = threads.create({ title: 'Ship it' }).id;
    const written = run(chat, 'running', 1);
    db.prepare("INSERT INTO message (id, thread_id, run_id, role, text, created_at) VALUES ('m', ?, ?, 'assistant', 'Half an', ?)").run(chat, written, AT(5));
    const last = (db.prepare('SELECT MAX(at) AS at FROM run_event WHERE run_id = ?').get(written) as { at: string }).at;
    const waiting = run(chat, 'queued', 2);

    expect(endCutShortRuns(db)).toBe(2);
    expect(row(written)).toEqual({ status: 'cancelled', error_code: null, ended_at: last, stopped_by: null });
    expect(row(waiting)).toMatchObject({ status: 'cancelled' });
    const said = db.prepare("SELECT payload FROM run_event WHERE run_id = ? AND kind = 'run_status'").all(written) as { payload: string }[];
    expect(said.map((e) => JSON.parse(e.payload) as unknown)).toEqual([{ id: written, status: 'cancelled', errorCode: null }]);
  });

  it('leaves a run that ended alone, and finds nothing the second time', () => {
    const chat = threads.create({ title: 'Ship it' }).id;
    const done = run(chat, 'done', 1);
    run(chat, 'running', 2);
    expect(endCutShortRuns(db)).toBe(1);
    expect(row(done)).toEqual({ status: 'done', error_code: null, ended_at: null, stopped_by: null });
    expect(endCutShortRuns(db)).toBe(0);
  });

  it('a helper whose run was cut short is no longer at work', () => {
    const chat = threads.create({ title: 'Ship it' }).id;
    const child = threads.create({ title: 'Helper' }).id;
    const ran = run(child, 'running', 1);
    const add = db.prepare("INSERT INTO delegate_task (id, parent_thread_id, child_thread_id, run_id, title, status, created_at, updated_at) VALUES (?, ?, ?, ?, 'Read it', ?, ?, ?)");
    add.run('d1', chat, child, ran, 'running', AT(1), AT(1));
    add.run('d2', chat, threads.create({ title: 'Second' }).id, null, 'running', AT(1), AT(1));
    add.run('d3', chat, threads.create({ title: 'Third' }).id, null, 'done', AT(1), AT(1));
    endCutShortRuns(db);
    expect(db.prepare('SELECT id, status FROM delegate_task ORDER BY id').all().map((r) => ({ ...r }))).toEqual([
      { id: 'd1', status: 'cancelled' },
      { id: 'd2', status: 'cancelled' },
      { id: 'd3', status: 'done' },
    ]);
  });

  it('keeps what a run had announced: whether that step ran is not known', () => {
    const chat = threads.create({ title: 'Ship it' }).id;
    const ran = run(chat, 'running', 1);
    db.prepare("INSERT INTO tool_run (id, run_id, tool, input_json, status, created_at, updated_at) VALUES ('t', ?, 'WebFetch', '{}', 'pending', ?, ?)").run(ran, AT(2), AT(2));
    endCutShortRuns(db);
    expect(db.prepare("SELECT status FROM tool_run WHERE id = 't'").get()).toEqual({ status: 'pending' });
  });
});
