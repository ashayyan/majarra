import { describe, expect, it } from 'vitest';
import { jobBlockSchema } from '@majarra/shared';
import { JobRunner } from '../../src/jobs/job-runner.js';
import { JobStore } from '../../src/jobs/job-store.js';
import { RoutineStore } from '../../src/routines/routine-store.js';
import { QueuedMessages, openDatabase, pauseEverything, runMigrations } from '../../src/store/index.js';
import { AT, count, fullV58, rows, type Db } from './full-v58.js';

function today(): Db {
  const db = fullV58();
  runMigrations(db);
  db.exec(`
    INSERT INTO goal_job (id, thread_id, goal, status, created_at, updated_at) VALUES ('j2', 't2', 'Book it', 'planning', '${AT}', '${AT}');
    INSERT INTO thread (id, title, bot_id, created_at, updated_at) VALUES ('t3', 'Third', 'b1', '${AT}', '${AT}'), ('t4', 'Fourth', 'b1', '${AT}', '${AT}');
    INSERT INTO goal_job (id, thread_id, goal, status, block_json, created_at, updated_at) VALUES
      ('j3', 't3', 'Pay it', 'blocked', '{"kind":"payment","question":"Pay?"}', '${AT}', '${AT}'),
      ('j4', 't4', 'Old', 'done', NULL, '${AT}', '${AT}');
    INSERT INTO routine (id, name, bot_id, prompt, schedule_json, timezone, enabled, next_run_at, created_at, updated_at) VALUES
      ('u2', 'Off', 'b1', 'x', '{"kind":"interval","minutes":60}', 'UTC', 0, NULL, '${AT}', '${AT}'),
      ('u3', 'On mail', 'b1', 'x', '{"kind":"event","source":"webhook","name":"mail"}', 'UTC', 1, NULL, '${AT}', '${AT}'),
      ('u4', 'Hourly', 'b1', 'x', '{"kind":"interval","minutes":60}', 'UTC', 1, '${AT}', '${AT}', '${AT}');
  `);
  return db;
}

describe('pauseEverything', () => {
  it('turns every routine off and makes every goal at work wait for the person', () => {
    const db = today();
    expect(pauseEverything(db)).toEqual({ routines: 3, jobs: 2, messages: 0 });
    const routines = new RoutineStore(db);
    expect(routines.due(Date.now() + 1e12)).toEqual([]);
    expect(routines.byEvent('webhook', 'mail')).toEqual([]);
    const jobs = new JobStore(db);
    expect(jobs.active()).toEqual([]);
    expect(rows(db, 'SELECT id, status FROM goal_job ORDER BY id')).toEqual([
      { id: 'j1', status: 'blocked' },
      { id: 'j2', status: 'blocked' },
      { id: 'j3', status: 'blocked' },
      { id: 'j4', status: 'done' },
    ]);
    // What a goal already asked is not lost.
    expect(jobs.get('j3')?.block).toEqual({ kind: 'payment', question: 'Pay?' });
    const asked = jobs.get('j1')?.block;
    expect(jobBlockSchema.parse(asked).question).toMatch(/older copy.*paused.*Stop/);
    expect(count(db, 'goal_item')).toBe(1);
    // Nothing more to pause.
    expect(pauseEverything(db)).toEqual({ routines: 0, jobs: 0, messages: 0 });
    db.close();
  });

  it('a paused goal starts nothing by itself, and goes on after the person says so', () => {
    const db = today();
    pauseEverything(db);
    const sent: string[] = [];
    const runner = new JobRunner({
      db,
      orchestrator: {
        send: ({ threadId }: { threadId: string }) => {
          sent.push(threadId);
          return { runId: 'r9', done: new Promise(() => undefined) };
        },
        cancelThread: () => undefined,
      } as never,
      checker: { check: () => Promise.resolve({ ok: false, detail: '' }) } as never,
    });
    expect(runner.resume()).toBe(0);
    expect(sent).toEqual([]);
    expect(runner.answer('j2', 'Yes, go on')).toBe(true);
    expect(new JobStore(db).get('j2')?.status).toBe('planning');
    runner.suspend();
    db.close();
  });

  it('keeps an answer that no turn has used yet, and gives it to the bot with the new one', () => {
    const db = today();
    db.exec("UPDATE goal_job SET clarified = 1, answer = 'Riyadh, Friday 8 pm' WHERE id = 'j2'");
    pauseEverything(db);
    const jobs = new JobStore(db);
    jobs.answer('j2', 'Go on');
    expect(jobs.get('j2')?.answer).toMatch(/^Go on\n.*Riyadh, Friday 8 pm/);
    // It belongs to that one turn, as every answer does.
    jobs.clearAnswer('j2');
    jobs.block('j2', { kind: 'decision', question: 'Which day?' });
    jobs.answer('j2', 'Monday');
    expect(jobs.get('j2')?.answer).toBe('Monday');
    db.close();
  });

  it('a message that waited in a chat stays there, whole, until the person sends it', () => {
    const db = today();
    const queue = new QueuedMessages(db);
    const waiting = queue.add('t1', 'Send the invoice');
    expect(pauseEverything(db).messages).toBe(1);
    expect(queue.list('t1')).toEqual([{ ...waiting, id: expect.any(String), held: true }]);
    const later = queue.add('t1', 'Written after');
    expect(queue.nextUp('t1')).toEqual(later);
    expect(queue.oldest('t1')?.text).toBe('Send the invoice');
    // Held once is held: pausing again counts only what is new.
    expect(pauseEverything(db).messages).toBe(1);
    expect(queue.nextUp('t1')).toBeNull();
    for (const { id } of queue.list('t1')) expect(queue.remove('t1', id)).toBe(true);
    db.close();
  });

  it('ends God mode sessions, which would go on after a restart', () => {
    const db = today();
    db.exec(`INSERT INTO god_session (id, scope_kind, thread_id, target_kind, started_at, ends_at, until_job_end, cap, currency, status, heartbeat_at, boot_id, app_version, seal)
      VALUES ('s1', 'chat', 't1', 'pc', '${AT}', '2099-01-01T00:00:00.000Z', 0, 10, 'USD', 'on', '${AT}', 'b', '1', '${'0'.repeat(64)}')`);
    pauseEverything(db);
    expect(rows(db, 'SELECT status, ended FROM god_session')).toEqual([{ status: 'ended', ended: 'app_closed' }]);
    db.close();
  });

  it('works on a database from before routines and goals', () => {
    const db = openDatabase(':memory:');
    expect(pauseEverything(db)).toEqual({ routines: 0, jobs: 0, messages: 0 });
    db.close();
  });

  it('also pauses what later versions add, when it is there', () => {
    const db = today();
    // The tables of versions 66 to 68, as far as the pause looks at them.
    db.exec(`
      ALTER TABLE goal_job ADD COLUMN held TEXT;
      CREATE TABLE routine_trigger (id TEXT PRIMARY KEY, enabled INTEGER NOT NULL);
      CREATE TABLE hook (id TEXT PRIMARY KEY, confirmed_hash TEXT);
      CREATE TABLE chat_pull (thread_id TEXT PRIMARY KEY, watching INTEGER NOT NULL, fix INTEGER NOT NULL);
      CREATE TABLE project_action (id TEXT PRIMARY KEY, on_copy INTEGER NOT NULL);
      CREATE TABLE limit_wait (thread_id TEXT PRIMARY KEY);
      CREATE TABLE task (id TEXT PRIMARY KEY, turn_at TEXT);
      INSERT INTO routine_trigger VALUES ('a', 1);
      INSERT INTO hook VALUES ('h', 'abc');
      INSERT INTO chat_pull VALUES ('t1', 1, 1);
      INSERT INTO project_action VALUES ('p', 1);
      INSERT INTO limit_wait VALUES ('t1');
      INSERT INTO task VALUES ('k', '${AT}');
    `);
    expect(pauseEverything(db)).toEqual({ routines: 3, jobs: 3, messages: 0 });
    // Held is the gate there, so the goal keeps its own state.
    expect(rows(db, 'SELECT id, status, held FROM goal_job ORDER BY id')).toEqual([
      { id: 'j1', status: 'running', held: 'restored' },
      { id: 'j2', status: 'planning', held: 'restored' },
      { id: 'j3', status: 'blocked', held: 'restored' },
      { id: 'j4', status: 'done', held: null },
    ]);
    expect(rows(db, 'SELECT enabled FROM routine_trigger')).toEqual([{ enabled: 0 }]);
    expect(rows(db, 'SELECT confirmed_hash FROM hook')).toEqual([{ confirmed_hash: null }]);
    expect(rows(db, 'SELECT watching, fix FROM chat_pull')).toEqual([{ watching: 0, fix: 0 }]);
    expect(rows(db, 'SELECT on_copy FROM project_action')).toEqual([{ on_copy: 0 }]);
    expect(count(db, 'limit_wait')).toBe(0);
    expect(rows(db, 'SELECT turn_at FROM task')).toEqual([{ turn_at: null }]);
    db.close();
  });

  it('is all or nothing', () => {
    const db = today();
    db.exec("CREATE TRIGGER no BEFORE UPDATE ON goal_job BEGIN SELECT RAISE(ABORT, 'no'); END;");
    expect(() => pauseEverything(db)).toThrow();
    expect(rows(db, 'SELECT COUNT(*) AS n FROM routine WHERE enabled = 1')).toEqual([{ n: 3 }]);
    db.close();
  });
});
