/** P12-M1b: files a bot remembers (migration 34): references only, never their text. */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { DatabaseSync } from 'node:sqlite';
import { BOT_FILES_MAX } from '@majarra/shared';
import { BotFiles, BotStore, BotStoreError, ThreadStore, openDatabase, runMigrations } from '../../src/store/index.js';
import { migrateDown } from '../../src/store/migrations.js';

let db: DatabaseSync;
let bots: BotStore;
let files: BotFiles;
let n = 0;

beforeEach(() => {
  db = openDatabase(':memory:');
  runMigrations(db);
  bots = new BotStore(db);
  n = 0;
  files = new BotFiles(db, () => new Date('2026-12-12T09:00:00.000Z'), () => `00000000-0000-4000-8000-${String(++n).padStart(12, '0')}`);
});
afterEach(() => db.close());

describe('BotFiles', () => {
  it('keeps only a name and a place, in the order added, and no column for text', () => {
    const bot = bots.create({ name: 'Analyst', avatar: 'oasis' });
    expect(files.add(bot.id, 'C:\\Users\\a\\Reports\\q3.xlsx.csv')).toEqual({ file: { id: expect.any(String) as unknown, name: 'q3.xlsx.csv', path: 'C:\\Users\\a\\Reports\\q3.xlsx.csv' } });
    files.add(bot.id, '/home/a/notes.md');
    expect(files.list(bot.id).map((f) => f.name)).toEqual(['q3.xlsx.csv', 'notes.md']);
    const columns = (db.prepare('PRAGMA table_info(bot_file)').all() as { name: string }[]).map((c) => c.name);
    expect(columns.sort()).toEqual(['added_at', 'bot_id', 'id', 'name', 'path']);
  });

  it('refuses the same file twice and more than the limit', () => {
    const bot = bots.create({ name: 'Analyst', avatar: 'oasis' });
    expect(files.add(bot.id, '/a/one.md')).toHaveProperty('file');
    expect(files.add(bot.id, '/a/one.md')).toEqual({ refused: 'duplicate' });
    for (let i = 1; i < BOT_FILES_MAX; i++) files.add(bot.id, `/a/f${String(i)}.md`);
    expect(files.add(bot.id, '/a/over.md')).toEqual({ refused: 'full' });
    expect(files.list(bot.id)).toHaveLength(BOT_FILES_MAX);
  });

  it('keeps each bot\'s files to that bot, and a deleted bot has none', () => {
    const a = bots.create({ name: 'A', avatar: 'oasis' });
    const b = bots.create({ name: 'B', avatar: 'oasis' });
    files.add(a.id, '/a/one.md');
    expect(files.list(b.id)).toEqual([]);
    bots.delete(a.id);
    expect(files.list(a.id)).toEqual([]);
    expect(() => files.add(a.id, '/a/two.md')).toThrow(BotStoreError);
  });

  it('points a missing file at its new place, and forgets one without touching others', () => {
    const bot = bots.create({ name: 'A', avatar: 'oasis' });
    const one = files.add(bot.id, '/a/one.md');
    const two = files.add(bot.id, '/a/two.md');
    if (!('file' in one) || !('file' in two)) throw new Error('not added');
    expect(files.repoint(bot.id, one.file.id, '/b/one-moved.md')).toEqual({ file: { id: one.file.id, name: 'one-moved.md', path: '/b/one-moved.md' } });
    expect(files.repoint(bot.id, one.file.id, '/a/two.md')).toEqual({ refused: 'duplicate' });
    expect(() => files.repoint(bot.id, '00000000-0000-4000-8000-000000000099', '/x.md')).toThrow(BotStoreError);
    expect(files.remove(bot.id, two.file.id)).toBe(true);
    expect(files.remove(bot.id, two.file.id)).toBe(false);
    expect(files.list(bot.id).map((f) => f.path)).toEqual(['/b/one-moved.md']);
  });

  it('sends the files only with the first message of a chat with that bot', () => {
    const bot = bots.create({ name: 'A', avatar: 'oasis' });
    const threads = new ThreadStore(db);
    const chat = threads.create({ title: 'Chat', botId: bot.id });
    const plain = threads.create({ title: 'Plain' });
    expect(files.botOfNewChat(chat.id)).toBe(bot.id);
    expect(files.botOfNewChat(plain.id)).toBeUndefined();
    threads.send({ threadId: chat.id, text: 'Hello' });
    expect(files.botOfNewChat(chat.id)).toBeUndefined();
  });

  it('migrates down cleanly', () => {
    // Every later migration is undone first, then bot_file's own (34).
    expect(migrateDown(db, 33).at(-1)).toBe(34);
    expect(db.prepare("SELECT 1 FROM sqlite_master WHERE name = 'bot_file'").get()).toBeUndefined();
  });
});
