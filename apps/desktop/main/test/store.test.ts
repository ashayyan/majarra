import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createRedactor } from '@majarra/core';
import { DB_FILE_NAME, openAppStore, seedStarterTeam } from '../src/store.js';

const dirs: string[] = [];
function tempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'majarra-main-'));
  dirs.push(dir);
  return dir;
}
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

describe('openAppStore', () => {
  it('creates the migrated database inside the per-user data folder', () => {
    const dir = tempDir();
    const store = openAppStore(dir);
    expect(existsSync(join(dir, DB_FILE_NAME))).toBe(true);
    const thread = store.threads.create({ title: 't' });
    store.close();

    const again = openAppStore(dir);
    expect(again.threads.list()).toEqual([thread]);
    // The orchestrator writes run and usage rows through the same connection.
    expect(again.db.prepare('SELECT COUNT(*) AS n FROM run').get()).toEqual({ n: 0 });
    again.close();
  });

  it('hands tool.get its input redacted with the given redactor (P4-B3)', () => {
    const vault = `vault-only/${'Qm9vbXNoYWth'}+value=`;
    const store = openAppStore(tempDir(), { redactor: createRedactor(() => [vault]) });
    const thread = store.threads.create({ title: 't' });
    store.db.prepare("INSERT INTO run (id, thread_id, engine, status, started_at) VALUES ('r', ?, 'fake', 'done', 'x')").run(thread.id);
    store.db
      .prepare("INSERT INTO tool_run (id, run_id, tool, input_json, status, created_at, updated_at) VALUES ('t1', 'r', 'Bash', ?, 'done', 'x', 'x')")
      .run(JSON.stringify({ command: `deploy ${vault}` }));
    const detail = store.threads.toolDetail('t1');
    expect(detail?.input).not.toContain(vault);
    expect(detail?.input).toContain('deploy ‹secret:vault›');
    store.close();
  });

  it('creates the data folder when it does not exist yet', () => {
    const dir = join(tempDir(), 'nested', 'Majarra');
    openAppStore(dir).close();
    expect(existsSync(join(dir, DB_FILE_NAME))).toBe(true);
  });

  it('fails loudly on a corrupt database file instead of starting empty', () => {
    const dir = tempDir();
    writeFileSync(join(dir, DB_FILE_NAME), 'this is not a sqlite file, just text padding'.repeat(200));
    expect(() => openAppStore(dir)).toThrow();
  });
});

describe('starter team on first run (P2-B6)', () => {
  const snapshot = (dir: string, locale: 'ar' | 'en' = 'en') => {
    const logged: unknown[] = [];
    const store = openAppStore(dir);
    seedStarterTeam(store, locale, (entry) => logged.push(entry));
    const result = {
      bots: store.bots.list().map((b) => b.name),
      rooms: store.db.prepare('SELECT COUNT(*) AS n FROM room').get(),
      members: store.db.prepare('SELECT COUNT(*) AS n FROM room_member').get(),
      logged,
    };
    return { store, result };
  };

  it('fresh profile → 3 bots and 1 room; the next start adds nothing', () => {
    const dir = tempDir();
    const first = snapshot(dir);
    expect(first.result).toEqual({
      bots: ['General', 'Researcher', 'Computer operator'],
      rooms: { n: 1 },
      members: { n: 3 },
      logged: [],
    });
    first.store.close();
    const second = snapshot(dir, 'ar');
    expect(second.result).toEqual(first.result);
    // Deleting every bot does not bring the team back.
    for (const bot of second.store.bots.list()) second.store.bots.delete(bot.id);
    second.store.close();
    const third = snapshot(dir);
    expect(third.result.bots).toEqual([]);
    third.store.close();
  });

  it('an Arabic first run names the team in Arabic', () => {
    const { store, result } = snapshot(tempDir(), 'ar');
    expect(result.bots).toEqual(['المساعد', 'الباحث', 'مشغّل الحاسوب']);
    store.close();
  });

  it('a failure is logged by event only and the app keeps going', () => {
    const dir = tempDir();
    const store = openAppStore(dir);
    store.db.exec("CREATE TRIGGER no_rooms BEFORE INSERT ON room BEGIN SELECT RAISE(ABORT, 'nope'); END;");
    const logged: unknown[] = [];
    expect(() => seedStarterTeam(store, 'en', (entry) => logged.push(entry))).not.toThrow();
    expect(logged).toEqual([{ event: 'starter-team-failed' }]);
    expect(store.bots.list()).toEqual([]);
    store.close();
  });
});
