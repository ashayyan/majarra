/**
 * A chat's own mode and model, picked when it starts (owner, 2026-12-11; migration 23).
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { DatabaseSync } from 'node:sqlite';
import { BotStore, RoomStoreError, ThreadStore, openDatabase, runMigrations } from '../../src/store/index.js';
import { MIGRATIONS, migrateDown } from '../../src/store/migrations.js';

let db: DatabaseSync;
let store: ThreadStore;

beforeEach(() => {
  db = openDatabase(':memory:');
  runMigrations(db);
  store = new ThreadStore(db);
});
afterEach(() => db.close());

describe('a chat picks its own mode and model', () => {
  it('keeps the mode and model it started with, in the list and the thread', () => {
    const t = store.create({ title: 'build', mode: 'full_access', model: 'claude-opus-5-5' });
    expect(t).toMatchObject({ mode: 'full_access', model: 'claude-opus-5-5' });
    expect(store.list()[0]).toMatchObject({ mode: 'full_access', model: 'claude-opus-5-5' });
    expect(store.get(t.id)).toMatchObject({ mode: 'full_access', model: 'claude-opus-5-5' });
    expect(store.choice(t.id)).toEqual({ mode: 'full_access', model: 'claude-opus-5-5' });
  });

  it('a chat with no pick has neither', () => {
    const t = store.create({ title: 'plain' });
    expect(t).not.toHaveProperty('mode');
    expect(t).not.toHaveProperty('model');
    expect(store.choice(t.id)).toEqual({});
    expect(store.choice('00000000-0000-4000-8000-000000000000')).toBeUndefined();
  });

  it('a room keeps its members\' own modes and models', () => {
    expect(() => store.create({ title: 'r', roomId: '00000000-0000-4000-8000-000000000000', mode: 'ask_always' })).toThrow(RoomStoreError);
  });

  it('the table refuses a mode that is not a chat mode, and a model that could pose as a flag', () => {
    const t = store.create({ title: 'x' });
    expect(() => db.prepare('UPDATE thread SET mode = ? WHERE id = ?').run('just_do_it', t.id)).toThrow();
    expect(() => db.prepare('UPDATE thread SET mode = ? WHERE id = ?').run('bypass', t.id)).toThrow();
    expect(() => db.prepare('UPDATE thread SET model = ? WHERE id = ?').run('--dangerously-skip-permissions', t.id)).toThrow();
    expect(() => db.prepare('UPDATE thread SET model = ? WHERE id = ?').run('', t.id)).toThrow();
  });

  it('a plain chat changes its model for later messages (P8-F2 /model), and clears it back to the default', () => {
    const t = store.create({ title: 'plain', mode: 'ask_always' });
    expect(store.setModel(t.id, 'sonnet')).toMatchObject({ id: t.id, model: 'sonnet', mode: 'ask_always' });
    expect(store.choice(t.id)).toEqual({ mode: 'ask_always', model: 'sonnet' });
    const cleared = store.setModel(t.id, null);
    expect(cleared).not.toBeNull();
    expect(cleared).not.toHaveProperty('model');
    expect(store.choice(t.id)).toEqual({ mode: 'ask_always' });
  });

  it('only a plain chat takes /model: an unknown thread is null, a bot\'s or room\'s chat is refused', () => {
    expect(store.setModel('00000000-0000-4000-8000-000000000000', 'opus')).toBeNull();
    const bot = new BotStore(db).create({ name: 'Mine', avatar: 'gold' });
    const botChat = store.create({ title: 'b', botId: bot.id });
    expect(() => store.setModel(botChat.id, 'opus')).toThrow(RoomStoreError);
    expect(store.choice(botChat.id)).toEqual({});
  });

  it('migration 23 rolls back cleanly', () => {
    expect(MIGRATIONS.map((m) => m.version)).toContain(23);
    migrateDown(db, 22);
    const cols = (db.prepare('PRAGMA table_info(thread)').all() as { name: string }[]).map((c) => c.name);
    expect(cols).not.toContain('mode');
    expect(cols).not.toContain('model');
  });
});
