import { beforeEach, afterEach, describe, expect, it } from 'vitest';
import type { DatabaseSync } from 'node:sqlite';
import { MIGRATIONS, openDatabase, runMigrations } from '../../src/store/index.js';

let db: DatabaseSync;
const now = '2026-12-10T09:00:00.000Z';

beforeEach(() => {
  db = openDatabase(':memory:');
  runMigrations(db);
});
afterEach(() => db.close());

function columns(table: string): string[] {
  return (db.prepare(`PRAGMA table_info(${table})`).all() as { name: string }[]).map((c) => c.name);
}

describe('schema v1', () => {
  it('gives bot the fields PLAN §3 lists', () => {
    expect(columns('bot')).toEqual(
      expect.arrayContaining([
        'id',
        'name',
        'avatar',
        'role_prompt',
        'engine',
        'model',
        'approval_level',
        'budget_daily',
        'tone',
      ]),
    );
  });

  it('only allows the plan statuses on tool_run', () => {
    db.exec(`INSERT INTO thread (id, title, created_at, updated_at) VALUES ('t1', 'x', '${now}', '${now}')`);
    db.exec(`INSERT INTO run (id, thread_id, engine, status, started_at) VALUES ('r1', 't1', 'fake', 'running', '${now}')`);
    const insert = db.prepare(
      'INSERT INTO tool_run (id, run_id, tool, status, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)',
    );
    for (const status of ['pending', 'approved', 'denied', 'done', 'error']) {
      insert.run(`tr-${status}`, 'r1', 'shell', status, now, now);
    }
    expect(() => insert.run('tr-bad', 'r1', 'shell', 'bogus', now, now)).toThrow(/CHECK/);
  });

  it('rejects a message for a thread that does not exist', () => {
    expect(() =>
      db
        .prepare('INSERT INTO message (id, thread_id, role, text, created_at) VALUES (?, ?, ?, ?, ?)')
        .run('m1', 'missing', 'user', 'hi', now),
    ).toThrow(/FOREIGN KEY/);
  });

  // Migration memory-store (P2-B3) rebuilds memory; its own test covers the new table.
  const beforeMemoryStore = MIGRATIONS.slice(0, MIGRATIONS.findIndex((m) => m.name === 'memory-store'));

  it('ties memory scope to bot_id', () => {
    db.close();
    db = openDatabase(':memory:');
    runMigrations(db, beforeMemoryStore);
    const insert = db.prepare('INSERT INTO memory (id, scope, bot_id, text, created_at) VALUES (?, ?, ?, ?, ?)');
    insert.run('m-user', 'user', null, 'Prefers short replies', now);
    expect(() => insert.run('m-bad-scope', 'team', null, 'x', now)).toThrow(/CHECK/);
    expect(() => insert.run('m-user-with-bot', 'user', 'b1', 'x', now)).toThrow(/CHECK|FOREIGN KEY/);
  });

  it('keeps memory_fts in sync with memory, Arabic included', () => {
    db.close();
    db = openDatabase(':memory:');
    runMigrations(db, beforeMemoryStore);
    const insert = db.prepare('INSERT INTO memory (id, scope, text, created_at) VALUES (?, ?, ?, ?)');
    insert.run('m1', 'user', 'Prefers short replies', now);
    insert.run('m2', 'user', 'lives in Riyadh', now);
    const match = db.prepare(
      'SELECT m.id FROM memory_fts f JOIN memory m ON m.rowid = f.rowid WHERE memory_fts MATCH ? ORDER BY rank',
    );
    expect(match.all('replies')).toEqual([{ id: 'm1' }]);
    expect(match.all('riyadh')).toEqual([{ id: 'm2' }]);

    db.prepare('UPDATE memory SET text = ? WHERE id = ?').run('lives in Jeddah', 'm2');
    expect(match.all('riyadh')).toEqual([]);
    expect(match.all('jeddah')).toEqual([{ id: 'm2' }]);

    db.prepare('DELETE FROM memory WHERE id = ?').run('m1');
    expect(match.all('replies')).toEqual([]);
  });

  it('has no column in vault_index that could hold a secret value', () => {
    const cols = columns('vault_index');
    expect(cols).toEqual(expect.arrayContaining(['label', 'kind', 'site']));
    for (const col of cols) expect(col).not.toMatch(/value|secret|password|token|key$/i);
  });

  it('keeps vault ciphertext as a non-empty blob tied to its vault_index row (P0-B5)', () => {
    expect(columns('vault')).toEqual(['id', 'ciphertext', 'updated_at']);
    db.prepare("INSERT INTO vault_index (id, label, kind, created_at) VALUES ('v1', 'openai', 'api_key', ?)").run(now);
    const insert = db.prepare('INSERT INTO vault (id, ciphertext, updated_at) VALUES (?, ?, ?)');
    expect(() => insert.run('missing', Buffer.from('x'), now)).toThrow(/FOREIGN KEY/);
    expect(() => insert.run('v1', Buffer.alloc(0), now)).toThrow(/CHECK/);
    expect(() => insert.run('v1', 'text, not a blob', now)).toThrow();
    insert.run('v1', Buffer.from('cipher'), now);
    db.exec("DELETE FROM vault_index WHERE id = 'v1'");
    expect(db.prepare('SELECT COUNT(*) AS n FROM vault').get()).toEqual({ n: 0 });
  });

  it('makes audit_entry append-only', () => {
    db.prepare('INSERT INTO audit_entry (at, actor, action) VALUES (?, ?, ?)').run(now, 'user', 'bot.create');
    expect(() => db.exec("UPDATE audit_entry SET action = 'tampered'")).toThrow(/append-only/);
    expect(() => db.exec('DELETE FROM audit_entry')).toThrow(/append-only/);
    expect(db.prepare('SELECT action FROM audit_entry').all()).toEqual([{ action: 'bot.create' }]);
  });
});
