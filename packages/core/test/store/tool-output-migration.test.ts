import { describe, expect, it } from 'vitest';
import { MIGRATIONS, migrateDown, openDatabase, runMigrations } from '../../src/store/index.js';
import { SCHEMA_V46 } from '../../src/store/schema-v46.js';

/** P9-B4: the tool-output store's tables and FTS5 index. */
const at = '2026-12-12T09:00:00.000Z';

describe('migration: tool outputs (P9-B4)', () => {
  it('is registered as tool-outputs, after every earlier migration', () => {
    expect(MIGRATIONS).toContain(SCHEMA_V46);
    expect(SCHEMA_V46.name).toBe('tool-outputs');
    expect(Math.max(...MIGRATIONS.filter((m) => m !== SCHEMA_V46).map((m) => m.version))).toBeLessThan(46);
  });

  it('checks the handle and the counts', () => {
    const db = openDatabase(':memory:');
    runMigrations(db);
    db.prepare("INSERT INTO thread (id, title, created_at, updated_at) VALUES ('t', 'x', ?, ?)").run(at, at);
    const insert = db.prepare('INSERT INTO tool_output (id, thread_id, tool, bytes, lines, cut, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)');
    expect(() => insert.run('bad', 't', 'x', 1, 1, 0, at)).toThrow(/CHECK/);
    expect(() => insert.run('out-0123456789ab', 't', 'x', -1, 1, 0, at)).toThrow(/CHECK/);
    expect(() => insert.run('out-0123456789ab', 'nope', 'x', 1, 1, 0, at)).toThrow(/FOREIGN KEY/);
    insert.run('out-0123456789ab', 't', 'x', 1, 1, 0, at);
    db.close();
  });

  it('down drops the tables and the trigger', () => {
    const db = openDatabase(':memory:');
    runMigrations(db);
    migrateDown(db, 45);
    const names = (db.prepare("SELECT name FROM sqlite_master WHERE name LIKE 'tool_output%'").all() as { name: string }[]).map((r) => r.name);
    expect(names).toEqual([]);
    db.close();
  });
});
