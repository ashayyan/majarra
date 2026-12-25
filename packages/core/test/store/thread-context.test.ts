import { afterEach, beforeEach, expect, it } from 'vitest';
import type { DatabaseSync } from 'node:sqlite';
import { ThreadContextStore, ThreadStore, openDatabase, runMigrations } from '../../src/store/index.js';

let db: DatabaseSync;
let store: ThreadContextStore;
let threadId: string;
let clock = 0;
const at = (n: number): string => new Date(Date.UTC(2026, 11, 24, 0, 0, n)).toISOString();
beforeEach(() => {
  db = openDatabase(':memory:');
  runMigrations(db);
  threadId = new ThreadStore(db).create({ title: 't' }).id;
  clock = 0;
  store = new ThreadContextStore(db, () => new Date(at((clock += 1))));
});
afterEach(() => db.close());

const claude = { engine: 'claude', model: 'claude-haiku-5-5' };

it('keeps the newest reading, with the window it once heard', () => {
  expect(store.get(threadId)).toBeNull();
  store.put(threadId, claude, { usedTokens: 4000, windowTokens: 200_000 });
  store.put(threadId, claude, { usedTokens: 5000, windowTokens: null });
  expect(store.get(threadId)).toEqual({ ...claude, usedTokens: 5000, windowTokens: 200_000, compactedAt: null });
});

it('says when the chat was last summed up, also after later readings', () => {
  store.put(threadId, claude, { usedTokens: 900, windowTokens: null, compacted: true });
  store.put(threadId, claude, { usedTokens: 1200, windowTokens: null });
  expect(store.get(threadId)).toMatchObject({ usedTokens: 1200, compactedAt: at(1) });
});

it('a run of the same engine that says nothing leaves the reading; another engine clears it', () => {
  store.put(threadId, claude, { usedTokens: 4000, windowTokens: 200_000, compacted: true });
  store.put(threadId, claude, null);
  expect(store.get(threadId)).toMatchObject({ usedTokens: 4000, windowTokens: 200_000 });
  store.put(threadId, { engine: 'devin', model: null }, null);
  expect(store.get(threadId)).toEqual({ engine: 'devin', model: null, usedTokens: null, windowTokens: null, compactedAt: null });
});

it("another model of the same engine does not take over the last one's window", () => {
  store.put(threadId, claude, { usedTokens: 4000, windowTokens: 200_000 });
  store.put(threadId, { engine: 'claude', model: 'claude-opus-5-6' }, null);
  expect(store.get(threadId)).toMatchObject({ usedTokens: 4000, windowTokens: null });
});

it('goes with its chat', () => {
  store.put(threadId, claude, { usedTokens: 1, windowTokens: null });
  db.prepare('DELETE FROM thread WHERE id = ?').run(threadId);
  expect(store.get(threadId)).toBeNull();
});
