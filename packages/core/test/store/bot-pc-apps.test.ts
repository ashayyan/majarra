/** P11-B10: the PC apps each bot may use (migration 24). Off by default. */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { DatabaseSync } from 'node:sqlite';
import { PC_APPS_MAX } from '@majarra/shared';
import { BotPcApps, BotStore, BotStoreError, ThreadStore, openDatabase, runMigrations } from '../../src/store/index.js';
import { MIGRATIONS, migrateDown } from '../../src/store/migrations.js';

let db: DatabaseSync;
let bots: BotStore;
let apps: BotPcApps;

beforeEach(() => {
  db = openDatabase(':memory:');
  runMigrations(db);
  bots = new BotStore(db);
  apps = new BotPcApps(db, () => new Date('2026-12-11T22:00:00.000Z'));
});
afterEach(() => db.close());

const codeOf = (fn: () => unknown): string | undefined => {
  try {
    fn();
  } catch (error) {
    return error instanceof BotStoreError ? error.code : `not a BotStoreError: ${String(error)}`;
  }
  return undefined;
};

describe('BotPcApps', () => {
  it('a new bot may use no PC app', () => {
    const bot = bots.create({ name: 'DJ', avatar: 'oasis' });
    expect(apps.list(bot.id)).toEqual([]);
  });

  it('keeps each app as its program file, sorted, with duplicates folded', () => {
    const bot = bots.create({ name: 'DJ', avatar: 'oasis' });
    expect(apps.set(bot.id, ['Spotify.exe', 'C:\\Program Files\\VideoLAN\\VLC\\vlc.exe', ' spotify.EXE '])).toEqual([
      'spotify.exe',
      'vlc.exe',
    ]);
    expect(apps.list(bot.id)).toEqual(['spotify.exe', 'vlc.exe']);
    expect(apps.set(bot.id, [])).toEqual([]);
  });

  it('refuses a name that is not a program file, and a list that is too long', () => {
    const bot = bots.create({ name: 'DJ', avatar: 'oasis' });
    apps.set(bot.id, ['spotify.exe']);
    for (const bad of ['spotify', 'run.bat', '', 'C:\\', '-x.exe', 'a'.repeat(120) + '.exe']) {
      expect(codeOf(() => apps.set(bot.id, [bad]))).toBe('BOT_INVALID');
    }
    const many = Array.from({ length: PC_APPS_MAX + 1 }, (_, i) => `app${String(i)}.exe`);
    expect(codeOf(() => apps.set(bot.id, many))).toBe('BOT_INVALID');
    expect(apps.list(bot.id)).toEqual(['spotify.exe']);
  });

  it('refuses an unknown or archived bot, and archiving a bot drops its apps', () => {
    expect(codeOf(() => apps.set('00000000-0000-4000-8000-000000000000', ['spotify.exe']))).toBe('BOT_NOT_FOUND');
    const bot = bots.create({ name: 'DJ', avatar: 'oasis' });
    new ThreadStore(db).create({ title: 'play', botId: bot.id });
    apps.set(bot.id, ['spotify.exe']);
    expect(bots.delete(bot.id)).toEqual({ archived: true });
    expect(apps.list(bot.id)).toEqual([]);
    expect(db.prepare('SELECT COUNT(*) AS n FROM bot_pc_app').get()).toEqual({ n: 0 });
    expect(codeOf(() => apps.set(bot.id, ['spotify.exe']))).toBe('BOT_NOT_FOUND');
  });

  it('finds the bot behind a thread, and none for a plain chat', () => {
    const bot = bots.create({ name: 'DJ', avatar: 'oasis' });
    const threads = new ThreadStore(db);
    expect(apps.botOfThread(threads.create({ title: 'play', botId: bot.id }).id)).toBe(bot.id);
    expect(apps.botOfThread(threads.create({ title: 'plain' }).id)).toBeUndefined();
    expect(apps.botOfThread('00000000-0000-4000-8000-000000000000')).toBeUndefined();
  });

  it('the table refuses a name with a folder or capitals', () => {
    const bot = bots.create({ name: 'DJ', avatar: 'oasis' });
    const insert = db.prepare('INSERT INTO bot_pc_app (bot_id, exe, added_at) VALUES (?, ?, ?)');
    expect(() => insert.run(bot.id, 'C:\\x.exe', 'now')).toThrow();
    expect(() => insert.run(bot.id, 'Spotify.exe', 'now')).toThrow();
  });

  it('migration 24 rolls back cleanly', () => {
    expect(MIGRATIONS.map((m) => m.version)).toContain(24);
    migrateDown(db, 23);
    expect(db.prepare("SELECT name FROM sqlite_master WHERE name = 'bot_pc_app'").get()).toBeUndefined();
  });
});
