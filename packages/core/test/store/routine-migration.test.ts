import { describe, expect, it } from 'vitest';
import { MIGRATIONS, currentVersion, migrateDown, openDatabase, runMigrations } from '../../src/store/index.js';

/**
 * P5-B1: routine, routine_run (which runs a routine started, for its daily cap) and the audit log's
 * routine kinds (audit_event rebuilt: rows, ids and the append-only triggers kept).
 */
type Db = ReturnType<typeof openDatabase>;
const columns = (db: Db, table: string): string[] =>
  (db.prepare(`PRAGMA table_info(${table})`).all() as { name: string }[]).map((c) => c.name);
const tables = (db: Db): string[] =>
  (db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all() as { name: string }[]).map((t) => t.name);
const UP_TO = MIGRATIONS.findIndex((m) => m.name === 'routines') + 1;
const AT = '2026-12-11T10:00:00.000Z';
const SCHEDULE = JSON.stringify({ kind: 'cron', expr: '0 9 * * *' });

function insertRoutine(db: Db, id: string, target: { bot?: string | null; room?: string | null } = { bot: 'b' }): void {
  db.prepare(
    `INSERT INTO routine (id, name, bot_id, room_id, prompt, schedule_json, timezone, created_at, updated_at)
     VALUES (?, 'Morning', ?, ?, 'hi', ?, 'Asia/Riyadh', ?, ?)`,
  ).run(id, target.bot ?? null, target.room ?? null, SCHEDULE, AT, AT);
}

describe('migration 14: routines', () => {
  it('is registered as version 14', () => {
    expect(UP_TO).toBeGreaterThan(0);
    expect(MIGRATIONS[UP_TO - 1]?.version).toBe(14);
  });

  it('adds routine with defaults and checks, and routine_run', () => {
    const db = openDatabase(':memory:');
    runMigrations(db, MIGRATIONS.slice(0, UP_TO));
    expect(columns(db, 'routine')).toEqual([
      'id', 'name', 'bot_id', 'room_id', 'prompt', 'schedule_json', 'timezone', 'enabled', 'cap_daily', 'catch_up',
      'thread_mode', 'thread_id', 'last_run_at', 'last_status', 'next_run_at', 'created_at', 'updated_at',
    ]);
    expect(columns(db, 'routine_run')).toEqual(['run_id', 'routine_id', 'trigger', 'created_at']);
    insertRoutine(db, 'r1');
    expect(db.prepare('SELECT enabled, catch_up, thread_mode, cap_daily FROM routine').get()).toEqual({
      enabled: 1,
      catch_up: 'run_once',
      thread_mode: 'same',
      cap_daily: null,
    });
    // Exactly one target.
    expect(() => insertRoutine(db, 'r2', { bot: null, room: null })).toThrow(/CHECK/);
    expect(() => insertRoutine(db, 'r3', { bot: 'b', room: 'x' })).toThrow(/CHECK/);
    for (const sql of [
      "UPDATE routine SET catch_up = 'burst'",
      "UPDATE routine SET thread_mode = 'any'",
      "UPDATE routine SET last_status = 'exploded'",
      'UPDATE routine SET cap_daily = -1',
      "UPDATE routine SET schedule_json = 'not json'",
      "UPDATE routine SET prompt = ''",
    ]) {
      expect(() => db.exec(sql)).toThrow(/CHECK/);
    }
    db.close();
  });

  it('a deleted run or routine takes its routine_run rows; a deleted thread clears thread_id', () => {
    const db = openDatabase(':memory:');
    runMigrations(db, MIGRATIONS.slice(0, UP_TO));
    db.exec(`INSERT INTO thread (id, title, created_at, updated_at) VALUES ('t', 'T', '${AT}', '${AT}')`);
    db.exec(`INSERT INTO run (id, thread_id, engine, status, started_at) VALUES ('run1', 't', 'fake', 'done', '${AT}')`);
    insertRoutine(db, 'r1');
    db.exec("UPDATE routine SET thread_id = 't'");
    db.prepare("INSERT INTO routine_run (run_id, routine_id, trigger, created_at) VALUES ('run1', 'r1', 'schedule', ?)").run(AT);
    expect(() =>
      db.prepare("INSERT INTO routine_run (run_id, routine_id, trigger, created_at) VALUES ('run1', 'r1', 'cron', ?)").run(AT),
    ).toThrow();
    db.exec("DELETE FROM thread WHERE id = 't'");
    expect(db.prepare('SELECT COUNT(*) AS n FROM routine_run').get()).toEqual({ n: 0 });
    expect(db.prepare('SELECT thread_id FROM routine').get()).toEqual({ thread_id: null });
    db.close();
  });

  it('rebuilds audit_event with routine kinds, keeping rows, ids, the sequence and append-only triggers', () => {
    const db = openDatabase(':memory:');
    runMigrations(db, MIGRATIONS.slice(0, UP_TO - 1));
    const insert = db.prepare('INSERT INTO audit_event (at, kind, summary) VALUES (?, ?, ?)');
    insert.run(AT, 'secret_put', 'openai');
    insert.run(AT, 'bot_change', 'created: General');
    expect(() => insert.run(AT, 'routine_change', 'created: Morning')).toThrow(/CHECK/);

    runMigrations(db, MIGRATIONS.slice(0, UP_TO));
    expect(columns(db, 'audit_event')).toEqual(['id', 'at', 'kind', 'thread_id', 'run_id', 'bot_id', 'room_id', 'summary']);
    expect(db.prepare('SELECT id, kind, summary FROM audit_event ORDER BY id').all()).toEqual([
      { id: 1, kind: 'secret_put', summary: 'openai' },
      { id: 2, kind: 'bot_change', summary: 'created: General' },
    ]);
    insert.run(AT, 'routine_change', 'created: Morning');
    insert.run(AT, 'routine_run', 'Morning: running');
    expect(db.prepare('SELECT MAX(id) AS id FROM audit_event').get()).toEqual({ id: 4 });
    expect(() => db.exec("UPDATE audit_event SET summary = 'x'")).toThrow(/append-only/);
    expect(() => db.exec('DELETE FROM audit_event')).toThrow(/append-only/);
    expect(() => insert.run(AT, 'made_up', '')).toThrow(/CHECK/);
    expect(tables(db)).not.toContain('audit_event_v14');
    db.close();
  });

  it('migrates back down: routines gone, routine audit rows dropped, the rest kept', () => {
    const db = openDatabase(':memory:');
    runMigrations(db, MIGRATIONS.slice(0, UP_TO));
    const insert = db.prepare('INSERT INTO audit_event (at, kind, summary) VALUES (?, ?, ?)');
    insert.run(AT, 'secret_put', 'openai');
    insert.run(AT, 'routine_change', 'created: Morning');
    insertRoutine(db, 'r1');
    expect(migrateDown(db, UP_TO - 1, MIGRATIONS.slice(0, UP_TO))).toEqual([UP_TO]);
    expect(currentVersion(db)).toBe(UP_TO - 1);
    expect(tables(db)).not.toContain('routine');
    expect(tables(db)).not.toContain('routine_run');
    expect(db.prepare('SELECT kind FROM audit_event').all()).toEqual([{ kind: 'secret_put' }]);
    expect(() => db.exec('DELETE FROM audit_event')).toThrow(/append-only/);
    expect(() => insert.run(AT, 'routine_change', 'x')).toThrow(/CHECK/);
    db.close();
  });
});
