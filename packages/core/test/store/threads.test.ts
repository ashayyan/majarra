import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { DatabaseSync } from 'node:sqlite';
import { ThreadNotFoundError, ThreadStore, openDatabase, runMigrations } from '../../src/store/index.js';

function fixedClock(start = Date.UTC(2026, 11, 10, 9, 0, 0)) {
  let t = start;
  return () => new Date((t += 1_000));
}

let db: DatabaseSync;
let store: ThreadStore;

beforeEach(() => {
  db = openDatabase(':memory:');
  runMigrations(db);
  store = new ThreadStore(db, { now: fixedClock() });
});
afterEach(() => db.close());

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

describe('ThreadStore', () => {
  it('creates a thread with a v4 uuid and timestamps', () => {
    const thread = store.create({ title: 'خطة الإطلاق' });
    expect(thread).toEqual({
      id: expect.stringMatching(UUID),
      title: 'خطة الإطلاق',
      createdAt: '2026-12-10T09:00:01.000Z',
      updatedAt: '2026-12-10T09:00:01.000Z',
    });
  });

  it('lists threads, most recently active first', () => {
    const a = store.create({ title: 'a' });
    const b = store.create({ title: 'b' });
    expect(store.list().map((t) => t.id)).toEqual([b.id, a.id]);
    store.send({ threadId: a.id, text: 'bump' });
    expect(store.list().map((t) => t.id)).toEqual([a.id, b.id]);
  });

  it('returns null for an unknown thread', () => {
    expect(store.get('00000000-0000-4000-8000-000000000000')).toBeNull();
  });

  it('stores a sent message as the user and returns it in order', () => {
    const thread = store.create({ title: 't' });
    const first = store.send({ threadId: thread.id, text: 'مرحبا' });
    const second = store.send({ threadId: thread.id, text: '  keeps spacing  ' });
    expect(first).toEqual({
      id: expect.stringMatching(UUID),
      threadId: thread.id,
      role: 'user',
      text: 'مرحبا',
      createdAt: '2026-12-10T09:00:02.000Z',
    });
    const detail = store.get(thread.id);
    expect(detail?.messages.map((m) => m.text)).toEqual(['مرحبا', '  keeps spacing  ']);
    expect(detail?.messages.map((m) => m.id)).toEqual([first.id, second.id]);
    expect(detail?.updatedAt).toBe(second.createdAt);
  });

  it('keeps message order stable when two share a timestamp', () => {
    const frozen = new ThreadStore(db, { now: () => new Date(Date.UTC(2026, 0, 1)) });
    const thread = frozen.create({ title: 't' });
    const texts = ['1', '2', '3', '4', '5'];
    for (const text of texts) frozen.send({ threadId: thread.id, text });
    expect(frozen.get(thread.id)?.messages.map((m) => m.text)).toEqual(texts);
  });

  it('refuses a message for an unknown thread and writes nothing', () => {
    expect(() => store.send({ threadId: '00000000-0000-4000-8000-000000000000', text: 'x' })).toThrow(
      ThreadNotFoundError,
    );
    expect(db.prepare('SELECT COUNT(*) AS n FROM message').get()).toEqual({ n: 0 });
  });

  it('stores hostile-looking text literally', () => {
    const title = "x'); DROP TABLE thread; --";
    const thread = store.create({ title });
    expect(store.get(thread.id)?.title).toBe(title);
    expect(store.list()).toHaveLength(1);
  });
});

describe('ThreadStore on disk', () => {
  const dirs: string[] = [];
  afterEach(() => {
    for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
  });

  it('keeps threads and messages across reopening the database', () => {
    const dir = mkdtempSync(join(tmpdir(), 'majarra-threads-'));
    dirs.push(dir);
    const path = join(dir, 'majarra.db');

    const first = openDatabase(path);
    runMigrations(first);
    const thread = new ThreadStore(first).create({ title: 'persisted' });
    new ThreadStore(first).send({ threadId: thread.id, text: 'still here' });
    first.close();

    const second = openDatabase(path);
    runMigrations(second);
    const detail = new ThreadStore(second).get(thread.id);
    expect(detail?.title).toBe('persisted');
    expect(detail?.messages.map((m) => m.text)).toEqual(['still here']);
    second.close();
  });
});
