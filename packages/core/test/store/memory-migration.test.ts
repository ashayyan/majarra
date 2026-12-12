import { describe, expect, it } from 'vitest';
import { MIGRATIONS, currentVersion, migrateDown, openDatabase, runMigrations } from '../../src/store/index.js';
import { SCHEMA_V7 } from '../../src/store/schema-v7.js';

/** P2-B3: the memory table gets a stable FTS rowid, a search column, a source and a size cap. */
type Db = ReturnType<typeof openDatabase>;

const columns = (db: Db, table: string): string[] =>
  (db.prepare(`PRAGMA table_info(${table})`).all() as { name: string }[]).map((c) => c.name);

const at = '2026-12-11T09:00:00.000Z';
const upTo = (v: number) => MIGRATIONS.filter((m) => m.version <= v);

describe('migration: memory store (P2-B3)', () => {
  it('is registered after usage-daily-rollup', () => {
    const i = MIGRATIONS.indexOf(SCHEMA_V7);
    expect(i).toBeGreaterThan(0);
    expect(MIGRATIONS[i - 1]?.name).toBe('usage-daily-rollup');
    expect(SCHEMA_V7.name).toBe('memory-store');
  });

  it('rebuilds memory with seq, search_text, source and source_run_id', () => {
    const db = openDatabase(':memory:');
    runMigrations(db);
    expect(columns(db, 'memory')).toEqual([
      'seq',
      'id',
      'scope',
      'bot_id',
      'text',
      'search_text',
      'source',
      'source_run_id',
      'superseded_by',
      'created_at',
      // P8-B1 (migration 43).
      'pinned',
      'outside',
    ]);
    const insert = db.prepare(
      'INSERT INTO memory (id, scope, text, search_text, source, source_run_id, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
    );
    insert.run('m1', 'user', 'x', 'x', 'user', null, at);
    expect(() => insert.run('m2', 'user', 'x'.repeat(501), 'x', 'user', null, at)).toThrow(/CHECK/);
    expect(() => insert.run('m3', 'user', '', '', 'user', null, at)).toThrow(/CHECK/);
    expect(() => insert.run('m4', 'user', 'x', 'x', 'other', null, at)).toThrow(/CHECK/);
    expect(() => insert.run('m5', 'user', 'x', 'x', 'user', 'r1', at)).toThrow(/CHECK|FOREIGN KEY/);
    expect(() => insert.run('m6', 'team', 'x', 'x', 'user', null, at)).toThrow(/CHECK/);
    db.close();
  });

  it('indexes search_text, not text, with the unicode61 remove_diacritics tokenizer', () => {
    const db = openDatabase(':memory:');
    runMigrations(db);
    const sql = (db.prepare("SELECT sql FROM sqlite_master WHERE name = 'memory_fts'").get() as { sql: string }).sql;
    expect(sql).toMatch(/search_text/);
    expect(sql).toMatch(/remove_diacritics 2/);
    db.prepare(
      "INSERT INTO memory (id, scope, text, search_text, source, created_at) VALUES ('m1', 'user', 'Café', 'cafe', 'user', ?)",
    ).run(at);
    const hit = db.prepare('SELECT m.id FROM memory_fts JOIN memory m ON m.seq = memory_fts.rowid WHERE memory_fts MATCH ?');
    expect(hit.all('cafe')).toEqual([{ id: 'm1' }]);
    db.prepare("UPDATE memory SET search_text = 'tea' WHERE id = 'm1'").run();
    expect(hit.all('cafe')).toEqual([]);
    expect(hit.all('tea')).toEqual([{ id: 'm1' }]);
    db.close();
  });

  it('keeps v1 rows across the upgrade, supersede links included', () => {
    const db = openDatabase(':memory:');
    runMigrations(db, upTo(SCHEMA_V7.version - 1));
    const insert = db.prepare('INSERT INTO memory (id, scope, text, source, created_at) VALUES (?, ?, ?, ?, ?)');
    insert.run('old', 'user', 'Lives in Riyadh', 'user', at);
    insert.run('new', 'user', 'Lives in Jeddah', null, at);
    db.prepare("UPDATE memory SET superseded_by = 'new' WHERE id = 'old'").run();

    runMigrations(db, upTo(SCHEMA_V7.version));
    expect(db.prepare('SELECT id, source, superseded_by FROM memory ORDER BY seq').all()).toEqual([
      { id: 'old', source: 'user', superseded_by: 'new' },
      { id: 'new', source: 'user', superseded_by: null },
    ]);
    const hit = db.prepare('SELECT m.id FROM memory_fts JOIN memory m ON m.seq = memory_fts.rowid WHERE memory_fts MATCH ?');
    expect(hit.all('jeddah')).toEqual([{ id: 'new' }]);
    db.close();
  });

  it('migrates down to the v1 memory table and back up', () => {
    const db = openDatabase(':memory:');
    const list = upTo(SCHEMA_V7.version);
    runMigrations(db, list);
    expect(migrateDown(db, SCHEMA_V7.version - 1, list)).toEqual([SCHEMA_V7.version]);
    expect(currentVersion(db)).toBe(SCHEMA_V7.version - 1);
    expect(columns(db, 'memory')).toEqual(['id', 'scope', 'bot_id', 'text', 'source', 'superseded_by', 'created_at']);
    // The v1 FTS triggers work again.
    db.prepare("INSERT INTO memory (id, scope, text, created_at) VALUES ('m1', 'user', 'riyadh', ?)").run(at);
    expect(db.prepare("SELECT rowid FROM memory_fts WHERE memory_fts MATCH 'riyadh'").all()).toHaveLength(1);
    db.prepare("DELETE FROM memory").run();
    expect(runMigrations(db, list)).toEqual([SCHEMA_V7.version]);
    expect(columns(db, 'memory')).toContain('search_text');
    db.close();
  });
});
