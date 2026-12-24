import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import path from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { libraryItemSchema } from '@majarra/shared';
import { BotStore, FolderStore, LibraryStore, openDatabase, runMigrations, ThreadStore, type LibraryRecord } from '../../src/index.js';
import { createRedactor } from '../../src/secrets/redact.js';

const HASH = 'a'.repeat(64);
const WORDS = { title: 'Plan', blocks: [{ kind: 'paragraph' as const, text: 'First we pack' }] };
let db: DatabaseSync;
let library: LibraryStore;
let botId: string;
let threadId: string;
const onChange = vi.fn();
let now = Date.parse('2026-12-24T10:00:00.000Z');

const file = (name: string, more: Partial<LibraryRecord> = {}): LibraryRecord => ({ kind: 'text', title: path.parse(name).name, name, source: 'file', ref: path.join(path.sep, 'work', name), botId, threadId, ...more });
const titles = (query?: Parameters<LibraryStore['list']>[0]) => library.list(query).items.map((i) => i.title);

beforeEach(() => {
  db = openDatabase(':memory:');
  runMigrations(db);
  botId = new BotStore(db).create({ name: 'Atlas', avatar: 'sky' }).id;
  threadId = new ThreadStore(db).create({ title: 'Trip', botId }).id;
  now = Date.parse('2026-12-24T10:00:00.000Z');
  onChange.mockClear();
  library = new LibraryStore({ db, redactor: createRedactor(() => ['hunter2-secret']), now: () => now, onChange });
});
afterEach(() => db.close());

describe('the library', () => {
  it('keeps one item for each file, board or link', () => {
    const id = library.record(file('plan.md', { bytes: 10, hash: HASH, body: 'pack the bags' }));
    expect(library.record(file('plan.md', { title: 'The plan', bytes: 12, hash: HASH }))).toBe(id);
    const { ref, hash, ...item } = library.get(id) ?? { ref: '', hash: '' };
    expect([ref, hash]).toEqual([path.join(path.sep, 'work', 'plan.md'), HASH]);
    expect(libraryItemSchema.parse({ ...item, missing: false })).toMatchObject({ title: 'The plan', bytes: 12, botId, threadId, kept: false, words: false });
    expect(titles({ find: 'bags' })).toEqual(['The plan']);
    const board = 'd0f8f6e1-1c58-4a35-8a3b-7d0a2f6f9c01';
    library.record({ kind: 'board', title: 'Sales', name: 'Sales', source: 'board', ref: board, botId: null, threadId: null, body: 'May 10' });
    expect(library.list({ kind: 'board' }).items).toMatchObject([{ boardId: board }]);
    library.forgetAt('board', board);
    expect(titles()).toEqual(['The plan']);
    expect(onChange).toHaveBeenCalledTimes(4);
  });

  it('finds words by how they begin, in the title, the name and the text', () => {
    library.record(file('trip.md', { title: 'Café list', body: 'Pack the bags for Lisbon' }));
    library.record(file('other.md', { body: 'Nothing here' }));
    expect(titles({ find: 'lisb pack' })).toEqual(['Café list']);
    expect(titles({ find: 'cafe' })).toEqual(['Café list']);
    expect(titles({ find: 'trip' })).toEqual(['Café list']);
    expect(titles({ find: 'lisbon nothing' })).toEqual([]);
    expect(titles({ find: '"*' })).toEqual([]);
    expect(titles({ find: '  ' })).toHaveLength(2);
    library.forget(library.list({ find: 'cafe' }).items[0]?.id ?? '');
    expect(titles({ find: 'lisbon' })).toEqual([]);
    expect(db.prepare('SELECT COUNT(*) AS n FROM library_fts').get()).toEqual({ n: 1 });
  });

  it('gives a page at a time and loses none, also when many came at once', () => {
    for (let i = 0; i < 120; i++) library.record(file(`f${String(i)}.md`));
    const seen: string[] = [];
    let before: string | undefined;
    for (let more = true; more; ) {
      const page = library.list({ before });
      expect(page.items.length).toBeLessThanOrEqual(50);
      seen.push(...page.items.map((i) => i.title));
      before = page.items.at(-1)?.at;
      ({ more } = page);
    }
    expect(seen).toEqual(Array.from({ length: 120 }, (_, i) => `f${String(119 - i)}`));
    expect(library.list({ botId: HASH }).items).toEqual([]);
  });

  it('stores no secret, and only so much text', () => {
    const id = library.record(file('keys.md', { title: 'Uses hunter2-secret', body: `${'word '.repeat(30_000)} tailword hunter2-secret`, words: { title: 'x', blocks: [{ kind: 'paragraph', text: 'hunter2-secret' }] } }));
    expect(library.get(id)?.title).not.toContain('hunter2');
    expect(library.words(id)).toBeNull();
    expect(titles({ find: 'tailword' })).toEqual([]);
    library.record(file('keys.md', { body: 'the hunter2-secret' }));
    expect(JSON.stringify([db.prepare('SELECT * FROM library_fts').all(), db.prepare('SELECT * FROM library_item').all()])).not.toContain('hunter2');
  });

  it('keeps the words of a document until its file is another', () => {
    const id = library.record(file('plan.docx', { kind: 'document', words: WORDS, hash: HASH }));
    library.setKept(id, true);
    library.record(file('plan.docx', { kind: 'document', hash: HASH }));
    expect([library.words(id), library.get(id)?.kept]).toEqual([WORDS, true]);
    expect(library.documents(5).map((d) => d.id)).toEqual([id]);
    library.record(file('plan.docx', { kind: 'document', words: WORDS, hash: HASH }));
    expect(library.get(id)?.kept).toBe(false);
    library.record(file('plan.docx', { kind: 'document', hash: 'b'.repeat(64) }));
    expect([library.words(id), library.documents(5)]).toEqual([null, []]);
  });

  it('names no chat that was deleted', () => {
    const id = library.record(file('plan.md'));
    db.prepare("UPDATE thread SET deleted_at = '2026-12-24T11:00:00.000Z' WHERE id = ?").run(threadId);
    expect(library.get(id)).toMatchObject({ threadId: null, botId });
  });

  it('follows a file and a folder that got another name', () => {
    const at = (...parts: string[]) => path.join(path.sep, 'work', ...parts);
    const a = library.record(file('q1/a.md', { ref: at('q1', 'a.md'), name: 'a.md', body: 'alpha' }));
    const b = library.record(file('q10.md', { ref: at('q10.md') }));
    library.moved(at('q1'), at('first'));
    expect([library.get(a)?.ref, library.get(b)?.ref]).toEqual([at('first', 'a.md'), at('q10.md')]);
    library.moved(at('first', 'a.md'), at('first', 'z.md'));
    expect(library.list({ find: 'z alpha' }).items).toMatchObject([{ id: a, name: 'z.md' }]);
    library.forgetFiles(at('first'));
    expect(titles()).toEqual(['q10']);
  });
});

describe('the folders the person added', () => {
  it('are there once each', () => {
    const folders = new FolderStore(db);
    folders.add({ name: 'Photos', path: '/home/me/Photos' });
    folders.add({ name: 'Again', path: '/home/me/Photos' });
    const [one] = folders.list();
    expect(folders.list()).toMatchObject([{ name: 'Photos', path: '/home/me/Photos' }]);
    expect(folders.get(one?.id ?? '')).toEqual(one);
    folders.remove(one?.id ?? '');
    expect(folders.list()).toEqual([]);
  });
});
