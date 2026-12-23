import { describe, expect, it } from 'vitest';
import type { DatabaseSync } from 'node:sqlite';
import { MIGRATIONS, RunEventLog, ThreadStore, migrateDown, openDatabase, runMigrations } from '../../src/store/index.js';
import { SCHEMA_V47 } from '../../src/store/schema-v47.js';

/** P7-B1: the append-only run event log, its backfill and its triggers. */
const at = (s: number): string => new Date(Date.UTC(2026, 11, 12, 9, 0, s)).toISOString();

const kinds = (db: DatabaseSync, threadId: string): string[] =>
  (db.prepare('SELECT kind FROM run_event WHERE thread_id = ? ORDER BY seq').all(threadId) as { kind: string }[]).map((r) => r.kind);

/** A chat written before the log existed: two turns, one with a tool, one that failed. */
function oldChat(db: DatabaseSync): void {
  db.prepare("INSERT INTO bot (id, name, avatar, engine, created_at, updated_at) VALUES ('b', 'Writer', 'x', 'fake', ?, ?)").run(at(0), at(0));
  db.prepare("INSERT INTO thread (id, title, bot_id, created_at, updated_at) VALUES ('t', 'Old', 'b', ?, ?)").run(at(0), at(9));
  const msg = db.prepare('INSERT INTO message (id, thread_id, run_id, bot_id, role, text, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)');
  msg.run('m1', 't', null, null, 'user', 'First', at(1));
  db.prepare("INSERT INTO run (id, thread_id, bot_id, engine, status, started_at) VALUES ('r1', 't', 'b', 'fake', 'done', ?)").run(at(2));
  db.prepare(
    "INSERT INTO tool_run (id, run_id, tool, input_json, status, created_at, updated_at) VALUES ('tr1', 'r1', 'list_files', '{\"path\":\"C:\\\\Users\"}', 'done', ?, ?)",
  ).run(at(3), at(3));
  msg.run('m2', 't', 'r1', 'b', 'assistant', 'First reply', at(3));
  msg.run('m3', 't', null, null, 'user', 'Second', at(4));
  db.prepare("INSERT INTO run (id, thread_id, bot_id, engine, status, error_code, started_at) VALUES ('r2', 't', 'b', 'fake', 'error', 'RATE_LIMITED', ?)").run(at(5));
  msg.run('m4', 't', 'r2', 'b', 'assistant', 'One moment', at(5));
}

describe('migration: run event log (P7-B1)', () => {
  it('is registered as run-event-log, after every earlier migration', () => {
    expect(MIGRATIONS).toContain(SCHEMA_V47);
    expect(SCHEMA_V47.name).toBe('run-event-log');
    // Every migration listed before it is older (a later one may follow it).
    const before = MIGRATIONS.slice(0, MIGRATIONS.indexOf(SCHEMA_V47));
    expect(before.length).toBeGreaterThan(0);
    expect(before.every((m) => m.version < SCHEMA_V47.version)).toBe(true);
  });

  it('backfills chats written before it, so their replay equals what they show', () => {
    const db = openDatabase(':memory:');
    runMigrations(db, MIGRATIONS.filter((m) => m.version < SCHEMA_V47.version));
    oldChat(db);
    runMigrations(db);
    const live = new ThreadStore(db).get('t');
    const replay = new RunEventLog(db).replay('t');
    expect(replay.messages).toEqual(live?.messages);
    expect(replay.messages[1]?.tools).toEqual([{ id: 'tr1', name: 'list_files', target: 'C:\\Users', status: 'done' }]);
    expect(replay.runs).toEqual([
      { id: 'r1', status: 'done' },
      { id: 'r2', status: 'error' },
    ]);
    // Old rows go in by time: a run before its reply, a reply before its tools at the same moment.
    expect(kinds(db, 't')).toEqual(['message', 'run_start', 'message', 'tool_call', 'message', 'run_start', 'message']);
    db.close();
  });

  it('appends every later write, in order, numbered per chat', () => {
    const db = openDatabase(':memory:');
    runMigrations(db);
    oldChat(db);
    db.prepare("UPDATE message SET text = text || ', done' WHERE id = 'm4'").run();
    db.prepare("UPDATE run SET status = 'cancelled' WHERE id = 'r2'").run();
    db.prepare("UPDATE tool_run SET risk_class = 'high' WHERE id = 'tr1'").run();
    db.prepare(
      "INSERT INTO usage_event (id, run_id, engine, source, input_tokens, output_tokens, created_at) VALUES ('u', 'r1', 'fake', 'result', 3, 4, ?)",
    ).run(at(6));
    expect(kinds(db, 't')).toEqual([
      'message',
      'run_start',
      'tool_call',
      'message',
      'message',
      'run_start',
      'message',
      'text',
      'run_status',
      'approval_request',
      'usage',
    ]);
    const seqs = (db.prepare("SELECT seq FROM run_event WHERE thread_id = 't' ORDER BY seq").all() as { seq: number }[]).map((r) => r.seq);
    expect(seqs).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]);
    const text = db.prepare("SELECT payload FROM run_event WHERE thread_id = 't' AND kind = 'text'").get() as { payload: string };
    expect(JSON.parse(text.payload)).toEqual({ id: 'm4', append: ', done' });
    expect(new RunEventLog(db).replay('t').messages).toEqual(new ThreadStore(db).get('t')?.messages);
    db.close();
  });

  it('is append-only: a logged event cannot be changed or taken out while its chat lives', () => {
    const db = openDatabase(':memory:');
    runMigrations(db);
    oldChat(db);
    expect(() => db.prepare("UPDATE run_event SET kind = 'x' WHERE thread_id = 't'").run()).toThrow(/append-only/);
    expect(() => db.prepare("DELETE FROM run_event WHERE thread_id = 't'").run()).toThrow(/append-only/);
    db.close();
  });

  it('a deleted bot leaves its replies without a bot in the replay too', () => {
    const db = openDatabase(':memory:');
    runMigrations(db);
    oldChat(db);
    db.prepare("UPDATE thread SET bot_id = NULL WHERE id = 't'").run();
    db.prepare("UPDATE run SET bot_id = NULL").run();
    db.prepare("DELETE FROM bot WHERE id = 'b'").run();
    const live = new ThreadStore(db).get('t');
    expect(live?.messages[1]?.botId).toBeUndefined();
    expect(new RunEventLog(db).replay('t').messages).toEqual(live?.messages);
    db.close();
  });

  it('goes with its chat', () => {
    const db = openDatabase(':memory:');
    runMigrations(db);
    oldChat(db);
    expect(kinds(db, 't').length).toBeGreaterThan(0);
    db.prepare("DELETE FROM thread WHERE id = 't'").run();
    expect(db.prepare('SELECT COUNT(*) AS n FROM run_event').get()).toEqual({ n: 0 });
    db.close();
  });

  it('down drops the table and its triggers', () => {
    const db = openDatabase(':memory:');
    runMigrations(db);
    migrateDown(db, SCHEMA_V47.version - 1);
    const names = db.prepare("SELECT name FROM sqlite_master WHERE name LIKE 'run_event%'").all();
    expect(names).toEqual([]);
    oldChat(db);
    db.close();
  });
});
