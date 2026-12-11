/** P2-B6: the starter team, created once on a fresh database. */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { BotStore, STARTER_TEAM, ensureStarterTeam, openDatabase, runMigrations } from '../../src/store/index.js';

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'majarra-starter-'));
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

/** One app start: open the file, migrate, ensure the team, close. */
function start(locale: 'ar' | 'en'): { created: boolean; bots: string[]; rooms: { name: string; members: number }[] } {
  const db = openDatabase(join(dir, 'majarra.db'));
  try {
    runMigrations(db);
    const bots = new BotStore(db);
    const result = ensureStarterTeam(db, bots, { locale });
    const rooms = db
      .prepare('SELECT r.name AS name, COUNT(m.bot_id) AS members FROM room r LEFT JOIN room_member m ON m.room_id = r.id GROUP BY r.id')
      .all() as { name: string; members: number }[];
    return { created: result.created, bots: bots.list().map((b) => b.name), rooms: rooms.map((r) => ({ ...r })) };
  } finally {
    db.close();
  }
}

describe('ensureStarterTeam (P2-B6)', () => {
  it('fresh database → 3 bots and 1 room with all three, in English', () => {
    expect(start('en')).toEqual({
      created: true,
      bots: ['General', 'Researcher', 'Computer operator'],
      rooms: [{ name: 'Starter team', members: 3 }],
    });
  });

  it('names follow the UI language at creation', () => {
    expect(start('ar')).toEqual({
      created: true,
      bots: ['المساعد', 'الباحث', 'مشغّل الحاسوب'],
      rooms: [{ name: 'فريق البداية', members: 3 }],
    });
  });

  it('second start → no duplicates, even in the other language', () => {
    start('en');
    expect(start('ar')).toEqual({
      created: false,
      bots: ['General', 'Researcher', 'Computer operator'],
      rooms: [{ name: 'Starter team', members: 3 }],
    });
  });

  it('after deleting every bot → not recreated', () => {
    start('en');
    const db = openDatabase(join(dir, 'majarra.db'));
    const bots = new BotStore(db);
    for (const bot of bots.list()) bots.delete(bot.id);
    db.close();
    expect(start('en')).toMatchObject({ created: false, bots: [] });
  });

  it('a database that already has bots gets no starter team, and is marked so it never will', () => {
    const db = openDatabase(join(dir, 'majarra.db'));
    runMigrations(db);
    const bots = new BotStore(db);
    bots.create({ name: 'Mine', avatar: 'gold' });
    expect(ensureStarterTeam(db, bots, { locale: 'en' }).created).toBe(false);
    for (const bot of bots.list()) bots.delete(bot.id);
    db.close();
    expect(start('en')).toMatchObject({ created: false, bots: [] });
  });

  it('each starter bot has a planet, a role prompt and an approval level', () => {
    const db = openDatabase(':memory:');
    runMigrations(db);
    const bots = new BotStore(db);
    ensureStarterTeam(db, bots, { locale: 'en' });
    const list = bots.list();
    expect(list.map((b) => [b.avatar, b.engine, b.approvalLevel])).toEqual([
      ['sky', 'claude', 'ask_risky'],
      ['oasis', 'claude', 'ask_risky'],
      ['rose', 'claude', 'ask_always'],
    ]);
    for (const bot of list) expect(bot.rolePrompt.length).toBeGreaterThan(20);
    expect(STARTER_TEAM).toHaveLength(3);
    db.close();
  });

  it('a failure part way writes nothing and leaves the flag unset', () => {
    const db = openDatabase(':memory:');
    runMigrations(db);
    const bots = new BotStore(db);
    db.exec("CREATE TRIGGER no_rooms BEFORE INSERT ON room BEGIN SELECT RAISE(ABORT, 'nope'); END;");
    expect(() => ensureStarterTeam(db, bots, { locale: 'en' })).toThrow();
    expect(bots.list()).toEqual([]);
    db.exec('DROP TRIGGER no_rooms;');
    expect(ensureStarterTeam(db, bots, { locale: 'en' }).created).toBe(true);
    db.close();
  });
});
