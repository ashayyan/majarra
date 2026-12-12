import { describe, expect, it } from 'vitest';
import { MIGRATIONS, currentVersion, migrateDown, openDatabase, runMigrations } from '../../src/store/index.js';

/** P7-B4: migration 43 keeps a chat's git worktree and its turns' snapshot trees. */
type Db = ReturnType<typeof openDatabase>;
const V = 43;
const tables = (db: Db): string[] =>
  (db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all() as { name: string }[]).map((r) => r.name);

describe(`migration ${V}: thread worktree`, () => {
  it(`is registered as version ${V}`, () => {
    expect(MIGRATIONS.find((m) => m.version === V)?.name).toBe('thread-worktree');
  });

  it('adds both tables, cascades from the thread, and migrates back down', () => {
    const db = openDatabase(':memory:');
    runMigrations(db, MIGRATIONS.filter((m) => m.version < V));
    expect(runMigrations(db, MIGRATIONS.filter((m) => m.version <= V))).toEqual([V]);
    expect(tables(db)).toEqual(expect.arrayContaining(['thread_worktree', 'worktree_turn']));
    db.prepare("INSERT INTO thread (id, title, created_at, updated_at) VALUES ('t', 'x', 'a', 'a')").run();
    db.prepare("INSERT INTO run (id, thread_id, engine, status, started_at) VALUES ('r', 't', 'claude', 'done', 'a')").run();
    db.prepare("INSERT INTO thread_worktree VALUES ('t', '/repo', '/wt/t', 'majarra/t', 'main', 'abc', 'a')").run();
    db.prepare("INSERT INTO worktree_turn VALUES ('r', 't', 'b1', 'b2', 1, 'a')").run();
    db.prepare("DELETE FROM thread WHERE id = 't'").run();
    expect(db.prepare('SELECT COUNT(*) AS n FROM thread_worktree').get()).toEqual({ n: 0 });
    expect(db.prepare('SELECT COUNT(*) AS n FROM worktree_turn').get()).toEqual({ n: 0 });
    expect(migrateDown(db, V - 1, MIGRATIONS.filter((m) => m.version <= V))).toEqual([V]);
    expect(currentVersion(db)).toBe(V - 1);
    expect(tables(db)).not.toContain('thread_worktree');
    db.close();
  });
});
