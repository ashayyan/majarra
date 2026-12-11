import { describe, expect, it } from 'vitest';
import { MIGRATIONS, currentVersion, migrateDown, openDatabase, runMigrations } from '../../src/store/index.js';
import { SCHEMA_V9 as SCHEMA_THREAD_SUMMARY } from '../../src/store/schema-v9.js';

/** P2-B4: one running summary per thread (and later per room member), with its exact index. */
type Db = ReturnType<typeof openDatabase>;

const columns = (db: Db, table: string): string[] =>
  (db.prepare(`PRAGMA table_info(${table})`).all() as { name: string }[]).map((c) => c.name);
const tables = (db: Db): string[] =>
  (db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all() as { name: string }[]).map((t) => t.name);

const at = '2026-12-11T09:00:00.000Z';
const V = SCHEMA_THREAD_SUMMARY.version;
const upTo = (v: number) => MIGRATIONS.filter((m) => m.version <= v);

function seed(db: Db): void {
  db.prepare("INSERT INTO thread (id, title, created_at, updated_at) VALUES ('t1', 't', ?, ?)").run(at, at);
  db.prepare("INSERT INTO message (id, thread_id, role, text, created_at) VALUES ('m1', 't1', 'user', 'hi', ?)").run(at);
}

const insert = (db: Db, values: { scope?: string; index?: string; covered?: string; tokens?: number; text?: string }) =>
  db
    .prepare(
      `INSERT INTO thread_summary (thread_id, scope_key, summary, index_json, covered_through_message_id,
         covered_messages, token_estimate, updated_at) VALUES ('t1', ?, ?, ?, ?, 1, ?, ?)`,
    )
    .run(
      values.scope ?? '',
      values.text ?? 'sum',
      values.index ?? '{"ids":[],"paths":[],"errors":[],"decisions":[]}',
      values.covered ?? 'm1',
      values.tokens ?? 10,
      at,
    );

describe('migration: thread summary (P2-B4)', () => {
  it('is registered (self-contained, renumbered at merge), named thread-summary', () => {
    expect(MIGRATIONS).toContain(SCHEMA_THREAD_SUMMARY);
    expect(SCHEMA_THREAD_SUMMARY.name).toBe('thread-summary');
  });

  it('adds thread_summary keyed by thread and scope, with checks', () => {
    const db = openDatabase(':memory:');
    runMigrations(db);
    expect(columns(db, 'thread_summary')).toEqual([
      'thread_id',
      'scope_key',
      'summary',
      'index_json',
      'covered_through_message_id',
      'covered_messages',
      'token_estimate',
      'updated_at',
    ]);
    seed(db);
    insert(db, {});
    // One row per thread and scope ('' = the whole thread; a bot id = that room member, P2-B2).
    expect(() => insert(db, {})).toThrow(/UNIQUE|PRIMARY KEY/);
    expect(() => insert(db, { scope: 'b1', index: 'not json' })).toThrow(/CHECK/);
    expect(() => insert(db, { scope: 'b2', tokens: -1 })).toThrow(/CHECK/);
    expect(() => insert(db, { scope: 'b3', covered: 'nope' })).toThrow(/FOREIGN KEY/);
    db.close();
  });

  it('a deleted thread takes its summary with it', () => {
    const db = openDatabase(':memory:');
    runMigrations(db);
    seed(db);
    insert(db, {});
    db.prepare("DELETE FROM thread WHERE id = 't1'").run();
    expect(db.prepare('SELECT COUNT(*) AS n FROM thread_summary').get()).toEqual({ n: 0 });
    db.close();
  });

  it('migrates down (drops the table) and back up', () => {
    const db = openDatabase(':memory:');
    const list = upTo(V);
    runMigrations(db, list);
    expect(migrateDown(db, V - 1, list)).toEqual([V]);
    expect(currentVersion(db)).toBe(V - 1);
    expect(tables(db)).not.toContain('thread_summary');
    expect(runMigrations(db, list)).toEqual([V]);
    expect(tables(db)).toContain('thread_summary');
    db.close();
  });
});
