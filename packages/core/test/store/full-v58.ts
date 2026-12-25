import { MIGRATIONS, migrateDown, openDatabase, runMigrations } from '../../src/store/index.js';

/** A database as the app before migration 59 left it, with rows in every table that the later migrations touch. */
export type Db = ReturnType<typeof openDatabase>;
export const AT = '2026-12-24T10:00:00.000Z';

const upTo = (version: number) => MIGRATIONS.filter((m) => m.version <= version);

export function fullV58(): Db {
  const db = openDatabase(':memory:');
  runMigrations(db, upTo(58));
  db.exec(`
    INSERT INTO bot (id, name, avatar, engine, created_at, updated_at) VALUES ('b1', 'Noor', 'sky', 'claude', '${AT}', '${AT}');
    INSERT INTO room (id, name, created_at, lead_bot_id) VALUES ('m1', 'Launch', '${AT}', 'b1');
    INSERT INTO room_member (room_id, bot_id) VALUES ('m1', 'b1');
    INSERT INTO thread (id, title, bot_id, created_at, updated_at) VALUES ('t1', 'First', 'b1', '${AT}', '${AT}'), ('t2', 'Second', 'b1', '${AT}', '${AT}');
    INSERT INTO run (id, thread_id, bot_id, engine, status, started_at) VALUES ('r1', 't1', 'b1', 'claude', 'done', '${AT}');
    INSERT INTO message (id, thread_id, run_id, role, text, created_at) VALUES ('g1', 't1', NULL, 'user', 'Hello', '${AT}'), ('g2', 't1', 'r1', 'assistant', 'Hi', '${AT}');
    INSERT INTO goal_job (id, thread_id, goal, status, created_at, updated_at) VALUES ('j1', 't1', 'Ship it', 'running', '${AT}', '${AT}');
    INSERT INTO goal_item (job_id, position, title, evidence_json, status, updated_at) VALUES ('j1', 0, 'Write it', '{}', 'open', '${AT}');
    INSERT INTO routine (id, name, bot_id, prompt, schedule_json, timezone, thread_id, created_at, updated_at) VALUES ('u1', 'Daily', 'b1', 'Report', '{}', 'UTC', 't1', '${AT}', '${AT}');
    INSERT INTO model_team (id, name, bot_id, roles_json, created_at, updated_at) VALUES ('w1', 'Pair', 'b1', '[]', '${AT}', '${AT}');
    INSERT INTO model_team_run (id, team_id, status, sent_back, started_at, ended_at) VALUES ('x1', 'w1', 'done', 1, '${AT}', '${AT}'), ('x2', 'w1', 'running', 0, '${AT}', NULL);
    INSERT INTO model_team_role_run (team_run_id, position, role_json, thread_id, estimate_json, status, cost_usd, turns)
      VALUES ('x1', 0, '{"a":1}', 't1', '{}', 'done', 0.5, 2), ('x1', 1, '{"a":2}', 't2', '{}', 'budget', NULL, 1), ('x2', 0, '{"a":3}', 't1', '{}', 'running', NULL, 0), ('x2', 1, '{"a":4}', 't2', '{}', 'not_started', NULL, 0);
  `);
  return db;
}

export const up = (db: Db, version: number): number[] => runMigrations(db, upTo(version));
export const down = (db: Db, version: number): number[] => migrateDown(db, version);
export const rows = (db: Db, sql: string): unknown[] => db.prepare(sql).all().map((r) => ({ ...r }));
export const count = (db: Db, table: string): number => (db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get() as { n: number }).n;
export const brokenLinks = (db: Db): unknown[] => db.prepare('PRAGMA foreign_key_check').all();

/** Every table's rows, to show that a migration keeps them. */
export function everyRow(db: Db): Record<string, unknown[]> {
  const tables = ['bot', 'room', 'room_member', 'thread', 'run', 'message', 'goal_job', 'goal_item', 'routine', 'model_team', 'model_team_run', 'model_team_role_run'];
  return Object.fromEntries(tables.map((t) => [t, rows(db, `SELECT * FROM ${t}`)]));
}

/** What the database is made of. SQLite puts quotes round a renamed table's name; that is no difference. */
export function schemaText(db: Db): string[] {
  return (db.prepare('SELECT type, name, sql FROM sqlite_master ORDER BY type, name').all() as { type: string; name: string; sql: string | null }[]).map(
    (r) => `${r.type} ${r.name} ${(r.sql ?? '').replace(`TABLE "${r.name}"`, `TABLE ${r.name}`)}`,
  );
}
