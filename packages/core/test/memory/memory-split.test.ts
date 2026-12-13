/**
 * P8-B1: the always-read memory. Pinned facts about the person (the profile, ≤ 1,500 chars) and a
 * bot's pinned notes (≤ 2,500) are always in context; the rest is the archive, found by FTS5.
 */
import type { DatabaseSync } from 'node:sqlite';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  BOT_MEMORY_MAX_CHARS,
  MemoryFullError,
  MemoryStore,
  USER_PROFILE_MAX_CHARS,
  renderMemorySplit,
} from '../../src/memory/memory-store.js';
import { openDatabase, runMigrations } from '../../src/store/index.js';

let db: DatabaseSync;
let store: MemoryStore;
let clock = 0;
const at = '2026-12-12T09:00:00.000Z';

beforeEach(() => {
  db = openDatabase(':memory:');
  runMigrations(db);
  clock = Date.parse(at);
  store = new MemoryStore(db, { now: () => new Date((clock += 1000)) });
  db.prepare("INSERT INTO bot (id, name, avatar, engine, created_at, updated_at) VALUES ('bot-a', 'A', 'a', 'claude', ?, ?)").run(at, at);
});
afterEach(() => db.close());

const fill = (n: number, ch = 'x') => ch.repeat(n);

describe('caps', () => {
  it('are 1,500 characters for the profile and 2,500 for a bot', () => {
    expect(USER_PROFILE_MAX_CHARS).toBe(1500);
    expect(BOT_MEMORY_MAX_CHARS).toBe(2500);
    expect(store.pinnedUsage({ scope: 'user' })).toEqual({ used: 0, max: 1500 });
    expect(store.pinnedUsage({ scope: 'bot', botId: 'bot-a' })).toEqual({ used: 0, max: 2500 });
  });

  it('refuses a pinned add past the cap and says how full it is', () => {
    store.add({ scope: 'user', text: fill(500), pinned: true });
    store.add({ scope: 'user', text: fill(500, 'y'), pinned: true });
    store.add({ scope: 'user', text: fill(450, 'z'), pinned: true });
    expect(store.pinnedUsage({ scope: 'user' })).toEqual({ used: 1450, max: 1500 });
    let error: unknown;
    try {
      store.add({ scope: 'user', text: fill(51, 'w'), pinned: true });
    } catch (e) {
      error = e;
    }
    expect(error).toBeInstanceOf(MemoryFullError);
    expect(error).toMatchObject({ used: 1450, max: 1500 });
    // Nothing was written.
    expect(store.list({ scope: 'user' })).toHaveLength(3);
  });

  it("'if_room' pins when it fits and archives when it does not", () => {
    store.add({ scope: 'bot', botId: 'bot-a', text: fill(500), pinned: true });
    store.add({ scope: 'bot', botId: 'bot-a', text: fill(500, 'b'), pinned: true });
    store.add({ scope: 'bot', botId: 'bot-a', text: fill(500, 'c'), pinned: true });
    store.add({ scope: 'bot', botId: 'bot-a', text: fill(500, 'd'), pinned: true });
    expect(store.add({ scope: 'bot', botId: 'bot-a', text: fill(400, 'e'), pinned: 'if_room' }).pinned).toBe(true);
    expect(store.add({ scope: 'bot', botId: 'bot-a', text: fill(200, 'f'), pinned: 'if_room' }).pinned).toBe(false);
  });

  it('counts each scope apart: a bot cap is not the profile cap', () => {
    store.add({ scope: 'user', text: fill(500), pinned: true });
    expect(store.pinnedUsage({ scope: 'bot', botId: 'bot-a' }).used).toBe(0);
  });
});

describe('setPinned', () => {
  it('pins and unpins a fact, keeping the cap', () => {
    store.add({ scope: 'user', text: fill(500), pinned: true });
    const a = store.add({ scope: 'user', text: fill(500, 'a') });
    const b = store.add({ scope: 'user', text: fill(450, 'b') });
    const c = store.add({ scope: 'user', text: fill(100, 'c') });
    expect(store.setPinned(a.id, true).pinned).toBe(true);
    expect(store.setPinned(b.id, true).pinned).toBe(true);
    expect(() => store.setPinned(c.id, true)).toThrow(MemoryFullError);
    expect(store.setPinned(a.id, false).pinned).toBe(false);
    expect(store.setPinned(c.id, true).pinned).toBe(true);
    expect(store.list({ scope: 'user' }).filter((f) => f.pinned)).toHaveLength(3);
  });
});

describe('supersede', () => {
  it('keeps a pinned fact pinned when the new text fits, and archives it when it does not', () => {
    store.add({ scope: 'user', text: fill(500), pinned: true });
    store.add({ scope: 'user', text: fill(500, 'y'), pinned: true });
    const a = store.add({ scope: 'user', text: fill(300, 'a'), pinned: true });
    const b = store.supersede(a.id, fill(500, 'b'));
    expect(b.pinned).toBe(true);
    expect(store.pinnedUsage({ scope: 'user' }).used).toBe(1500);
    store.setPinned(b.id, false);
    store.add({ scope: 'user', text: fill(200, 'c'), pinned: true });
    store.setPinned(b.id, false);
    const d = store.add({ scope: 'user', text: fill(250, 'd'), pinned: true });
    const e = store.supersede(d.id, fill(400, 'e'));
    expect(e.pinned).toBe(false);
  });

  it('keeps the outside mark on every later version', () => {
    const a = store.add({ scope: 'user', text: 'Reads Al-Jazeera each morning', outside: true });
    expect(a.outside).toBe(true);
    expect(store.supersede(a.id, 'Reads the news each morning').outside).toBe(true);
  });
});

describe('pinned and retrieve', () => {
  it('lists pinned facts oldest first, and retrieve can leave them out', () => {
    store.add({ scope: 'user', text: 'Lives in Riyadh', pinned: true });
    store.add({ scope: 'user', text: 'Works in Riyadh as an engineer', pinned: true });
    store.add({ scope: 'user', text: 'Visited Riyadh zoo last year' });
    expect(store.pinned({ scope: 'user' }).map((f) => f.text)).toEqual(['Lives in Riyadh', 'Works in Riyadh as an engineer']);
    expect(store.retrieve('Riyadh', { scope: 'user', pinned: false }).map((f) => f.text)).toEqual(['Visited Riyadh zoo last year']);
    expect(store.retrieve('Riyadh', { scope: 'user' })).toHaveLength(3);
  });

  it("a bot's pinned list is its own notes only", () => {
    store.add({ scope: 'user', text: 'Profile fact', pinned: true });
    store.add({ scope: 'bot', botId: 'bot-a', text: 'Bot note', pinned: true });
    expect(store.pinned({ scope: 'bot', botId: 'bot-a' }).map((f) => f.text)).toEqual(['Bot note']);
  });
});

describe('renderMemorySplit', () => {
  it('puts the profile, the notes and the related facts under their own headers, one line each', () => {
    const block = renderMemorySplit({
      profile: [{ id: 'p', text: 'Prefers\nshort replies', outside: false }],
      notes: [{ id: 'n', text: 'Deploys on Sundays', outside: true }],
      related: [{ id: 'r', text: 'Visited Riyadh zoo', outside: false }],
    });
    expect(block.text).toContain('About the person');
    expect(block.text).toContain('- Prefers short replies');
    expect(block.text).toContain('Your own notes');
    expect(block.text).toContain('- Deploys on Sundays (from a chat that read outside content)');
    expect(block.text).toContain('- Visited Riyadh zoo');
    expect(block.factIds).toEqual(['p', 'n', 'r']);
  });

  it('is empty with nothing to say', () => {
    expect(renderMemorySplit({ profile: [], notes: [], related: [] }).text).toBe('');
  });
});
