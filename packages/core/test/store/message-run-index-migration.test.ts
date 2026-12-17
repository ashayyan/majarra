import { describe, expect, it } from 'vitest';
import { MIGRATIONS, currentVersion, migrateDown, openDatabase, runMigrations } from '../../src/store/index.js';

/** Speed pass: migration 49 indexes message by run, for the reply-text lookups of jobs, rooms and helpers. */
type Db = ReturnType<typeof openDatabase>;

const indexes = (db: Db): string[] =>
  (db.prepare("SELECT name FROM sqlite_master WHERE type = 'index' AND tbl_name = 'message'").all() as { name: string }[]).map(
    (r) => r.name,
  );

describe('migration 49: message run index', () => {
  it('is registered as version 49', () => {
    expect(MIGRATIONS.find((m) => m.version === 49)?.name).toBe('message-run-index');
  });

  it('adds message_run, keeps the messages, and migrates back down', () => {
    const db = openDatabase(':memory:');
    runMigrations(db, MIGRATIONS.filter((m) => m.version < 49));
    db.prepare("INSERT INTO thread (id, title, created_at, updated_at) VALUES ('t', 'x', 'a', 'a')").run();
    db.prepare("INSERT INTO run (id, thread_id, engine, status, started_at) VALUES ('r', 't', 'claude', 'done', 'a')").run();
    db.prepare("INSERT INTO message (id, thread_id, run_id, role, text, created_at) VALUES ('m', 't', 'r', 'assistant', 'hi', 'a')").run();
    expect(indexes(db)).not.toContain('message_run');
    expect(runMigrations(db, MIGRATIONS.filter((m) => m.version <= 49))).toEqual([49]);
    expect(indexes(db)).toContain('message_run');
    expect(db.prepare('SELECT id FROM message').all()).toEqual([{ id: 'm' }]);
    expect(migrateDown(db, 48, MIGRATIONS.filter((m) => m.version <= 49))).toEqual([49]);
    expect(currentVersion(db)).toBe(48);
    expect(indexes(db)).not.toContain('message_run');
    db.close();
  });
});
