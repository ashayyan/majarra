import { describe, expect, it } from 'vitest';
import { MIGRATIONS, migrateDown, openDatabase, runMigrations } from '../../src/store/index.js';
import { SCHEMA_V44 } from '../../src/store/schema-v44.js';

/** P8-B1: pinned memory, outside marks, memory-tool proposals and the session search index. */
type Db = ReturnType<typeof openDatabase>;

const at = '2026-12-12T09:00:00.000Z';
const upTo = (v: number) => MIGRATIONS.filter((m) => m.version <= v);
const columns = (db: Db, table: string): string[] =>
  (db.prepare(`PRAGMA table_info(${table})`).all() as { name: string }[]).map((c) => c.name);

describe('migration: memory split (P8-B1)', () => {
  it('is registered as memory-split', () => {
    expect(MIGRATIONS).toContain(SCHEMA_V44);
    expect(SCHEMA_V44.name).toBe('memory-split');
  });

  it('adds pinned and outside to memory and the memory-tool columns to learn_proposal', () => {
    const db = openDatabase(':memory:');
    runMigrations(db);
    expect(columns(db, 'memory')).toEqual(expect.arrayContaining(['pinned', 'outside']));
    expect(columns(db, 'learn_proposal')).toEqual(expect.arrayContaining(['action', 'target_id', 'pinned', 'outside']));
    expect(() =>
      db.prepare("INSERT INTO memory (id, scope, text, search_text, source, created_at, pinned) VALUES ('m', 'user', 'x', 'x', 'user', ?, 2)").run(at),
    ).toThrow(/CHECK/);
    db.close();
  });

  it('pins existing facts newest first while they fit under the caps', () => {
    const db = openDatabase(':memory:');
    runMigrations(db, upTo(43));
    db.prepare("INSERT INTO bot (id, name, avatar, engine, created_at, updated_at) VALUES ('b1', 'B', 'a', 'claude', ?, ?)").run(at, at);
    const insert = db.prepare('INSERT INTO memory (id, scope, bot_id, text, search_text, source, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)');
    // 4 user facts of 450 chars: 3 fit under 1,500, the oldest does not.
    for (let i = 0; i < 4; i += 1) insert.run(`u${i}`, 'user', null, 'x'.repeat(450), 'x', 'user', `2026-12-0${i + 1}T00:00:00.000Z`);
    // 6 bot facts of 450 chars: 5 fit under 2,500.
    for (let i = 0; i < 6; i += 1) insert.run(`b${i}`, 'bot', 'b1', 'y'.repeat(450), 'y', 'user', `2026-12-0${i + 1}T00:00:00.000Z`);
    runMigrations(db);
    const pinned = (db.prepare('SELECT id FROM memory WHERE pinned = 1 ORDER BY id').all() as { id: string }[]).map((r) => r.id);
    expect(pinned).toEqual(['b1', 'b2', 'b3', 'b4', 'b5', 'u1', 'u2', 'u3']);
    db.close();
  });

  it('drops a deleted message from the search index at once', () => {
    const db = openDatabase(':memory:');
    runMigrations(db);
    db.prepare("INSERT INTO thread (id, title, created_at, updated_at) VALUES ('t', 'x', ?, ?)").run(at, at);
    db.prepare("INSERT INTO message (id, thread_id, role, text, created_at) VALUES ('m1', 't', 'user', 'hello', ?)").run(at);
    const { rid } = db.prepare("SELECT rowid AS rid FROM message WHERE id = 'm1'").get() as { rid: number };
    db.prepare("INSERT INTO message_fts (rowid, search_text, message_id) VALUES (?, 'hello', 'm1')").run(rid);
    db.prepare("DELETE FROM thread WHERE id = 't'").run();
    expect(db.prepare('SELECT COUNT(*) AS n FROM message_fts').get()).toEqual({ n: 0 });
    db.close();
  });

  it('rolls back cleanly', () => {
    const db = openDatabase(':memory:');
    runMigrations(db);
    migrateDown(db, 43);
    expect(columns(db, 'memory')).not.toContain('pinned');
    expect(columns(db, 'learn_proposal')).not.toContain('action');
    expect(db.prepare("SELECT name FROM sqlite_master WHERE name LIKE 'message_fts%'").all()).toEqual([]);
    expect(runMigrations(db, upTo(44))).toEqual([44]);
    db.close();
  });
});
