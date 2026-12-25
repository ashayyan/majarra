/** The library and its folders on a real disk: what main shows, and what it refuses. */
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { BotStore, DocumentTools, DraftStore, openDatabase, patternRedactor, runMigrations, ThreadStore } from '@majarra/core';
import { libraryRequestSchemas, libraryResponseSchemas, sheetRequestSchemas, type LibraryChannel } from '@majarra/shared';
import { FrameStore } from '../src/composer.js';
import { BusyError, NotFoundError, NotImplementedError } from '../src/ipc-router.js';
import { createLibrary, type LibraryDeps, type LibraryService } from '../src/library.js';
import { sheetHandlers } from '../src/sheet-handlers.js';
import type { SheetService } from '../src/sheets.js';

const NOBODY = '3f2504e0-4f89-41d3-9a0c-0305e82c3399';
let base: string;
let work: string;
let chat: string;
let added: string;
let db: DatabaseSync;
let botId: string;
let threadId: string;
let library: LibraryService;
let documents: DocumentTools;
let open: string[];
let picked: string[];
const sent = vi.fn();
const reveal = vi.fn();
const trash = vi.fn((at: string) => {
  rmSync(at, { recursive: true });
  return Promise.resolve();
});
const moved = vi.fn(() => Promise.resolve());

function make(more: Partial<LibraryDeps> = {}): LibraryService {
  return createLibrary({
    db,
    redactor: patternRedactor,
    workDir: work,
    folderFor: (id) => (id === threadId ? { dir: chat, copy: false } : null),
    sheets: () => ({
      uses: (real) => open.includes(real),
      moved,
      table: (at, ask) => Promise.resolve(at.endsWith('.csv') ? { columns: [ask.sheet ?? 'A'], rows: [[1]] } : null),
      words: (at) => Promise.resolve(readFileSync(at, 'utf8')),
    }),
    preview: (id, words) => documents.preview(id, words),
    frames: new FrameStore(),
    send: sent,
    showOpenDialog: () => Promise.resolve({ canceled: picked.length === 0, filePaths: picked }),
    showItemInFolder: reveal,
    trashItem: trash,
    ...more,
  });
}

/** Asks as the window does, and holds the answer to the contract. */
async function ask(channel: LibraryChannel, payload: object): Promise<unknown> {
  const handlers = sheetHandlers(() => () => Promise.reject(new NotImplementedError('x')), { library }) as unknown as Record<string, (p: unknown) => Promise<unknown>>;
  return libraryResponseSchemas[channel].parse(await handlers[channel]?.(libraryRequestSchemas[channel].parse(payload)));
}
const put = (at: string, text = 'x'): string => {
  mkdirSync(path.dirname(at), { recursive: true });
  writeFileSync(at, text);
  return at;
};
const remember = (at: string) => library.remember({ path: at, title: path.parse(at).name, threadId, botId });

beforeEach(() => {
  base = realpathSync(mkdtempSync(path.join(tmpdir(), 'majarra-library-')));
  [work, chat, added] = ['workspace', 'project', 'photos'].map((name) => path.join(base, name)) as [string, string, string];
  for (const dir of [work, chat, added]) mkdirSync(dir);
  db = openDatabase(':memory:');
  runMigrations(db);
  botId = new BotStore(db).create({ name: 'Atlas', avatar: 'sky' }).id;
  threadId = new ThreadStore(db).create({ title: 'Trip', botId }).id;
  open = [];
  picked = [];
  for (const spy of [sent, reveal, trash, moved]) spy.mockClear();
  library = make();
  documents = new DocumentTools({ workspaceDir: work, library: library.store });
});
afterEach(() => {
  db.close();
  rmSync(base, { recursive: true, force: true });
});

describe('the library', () => {
  it('shows what was made and which files are gone, never a path', async () => {
    const id = await remember(put(path.join(work, 'sales.csv'), 'May,10'));
    await remember(put(path.join(chat, 'notes.md'), 'Pack the bags'));
    expect(sent).toHaveBeenLastCalledWith({ kind: 'library' });
    rmSync(path.join(chat, 'notes.md'));
    const list = await ask('library.list', {});
    expect(list).toMatchObject({ items: [{ name: 'notes.md', kind: 'text', missing: true, threadId, botId }, { id, name: 'sales.csv', kind: 'sheet', missing: false, bytes: 6 }], more: false });
    expect(JSON.stringify(list)).not.toContain(base);
    expect(await ask('library.list', { find: 'may' })).toMatchObject({ items: [{ id }] });
    expect(await ask('library.list', { find: 'bags', kind: 'sheet' })).toMatchObject({ items: [] });
  });

  it('reveals, keeps, forgets and bins an item, and no file that is open', async () => {
    const file = put(path.join(work, 'sales.csv'));
    const id = await remember(file);
    expect(await ask('library.act', { id, action: 'keep' })).toEqual({ done: true });
    expect(await ask('library.list', {})).toMatchObject({ items: [{ kept: true }] });
    await ask('library.act', { id, action: 'reveal' });
    expect(reveal).toHaveBeenCalledWith(file);
    open = [file];
    await expect(ask('library.act', { id, action: 'trash' })).rejects.toBeInstanceOf(BusyError);
    expect(trash).not.toHaveBeenCalled();
    open = [];
    await ask('library.act', { id, action: 'trash' });
    expect(trash).toHaveBeenCalledWith(file);
    expect(await ask('library.list', {})).toEqual({ items: [], more: false });
    await expect(ask('library.act', { id, action: 'keep' })).rejects.toBeInstanceOf(NotFoundError);
    const other = put(path.join(work, 'plan.md'));
    await ask('library.act', { id: await remember(other), action: 'forget' });
    expect(existsSync(other)).toBe(true);
    expect(await ask('library.list', {})).toEqual({ items: [], more: false });
  });

  it('never follows a link put in the place of a file', async () => {
    const file = put(path.join(work, 'plan.md'));
    const id = await remember(file);
    const secret = put(path.join(base, 'secret.md'));
    rmSync(file);
    symlinkSync(secret, file);
    for (const action of ['reveal', 'trash']) await expect(ask('library.act', { id, action })).rejects.toBeInstanceOf(NotFoundError);
    expect(await library.toOpen({ libraryId: id })).toEqual({ ok: false, problem: 'gone' });
    expect(existsSync(secret)).toBe(true);
  });

  it('finds the file to open, and the chat it came from', async () => {
    const file = put(path.join(work, 'sales.csv'));
    expect(await library.toOpen({ libraryId: await remember(file) })).toEqual({ ok: true, path: file, threadId });
    expect(await library.toOpen({ libraryId: NOBODY })).toEqual({ ok: false, problem: 'gone' });
    expect(await library.toOpen({ root: 'work', path: 'sales.csv' })).toEqual({ ok: true, path: file, threadId: null });
    put(path.join(chat, 'a.csv'));
    expect(await library.toOpen({ root: `chat:${threadId}`, path: 'a.csv' })).toEqual({ ok: true, path: path.join(chat, 'a.csv'), threadId });
    expect(await library.toOpen({ root: 'work', path: '../secret.md' })).toEqual({ ok: false, problem: 'outside' });
  });

  it('keeps boards and their figures: a sheet of the library as a table', async () => {
    const board = '3f2504e0-4f89-41d3-9a0c-0305e82c3388';
    library.boards.record({ kind: 'board', title: 'Sales', name: 'Sales', source: 'board', ref: board, botId, threadId, body: 'May 10' });
    const items = library.store.list().items;
    expect(items).toMatchObject([{ boardId: board }]);
    await expect(ask('library.act', { id: items[0]?.id, action: 'trash' })).rejects.toBeInstanceOf(NotFoundError);
    expect(await library.toOpen({ libraryId: items[0]?.id ?? '' })).toEqual({ ok: false, problem: 'not_supported' });
    library.boards.forget(board);
    const libraryId = await remember(put(path.join(work, 'sales.csv')));
    expect(await library.reader.read({ libraryId, sheet: 'May' })).toEqual({ columns: ['May'], rows: [[1]] });
    expect(await library.reader.read({ libraryId: await remember(put(path.join(work, 'plan.md'))) })).toBeNull();
    expect(await library.reader.read({ libraryId: NOBODY })).toBeNull();
  });

  it('takes in what a run made, and a look that fails stops nothing', async () => {
    const at = new Date(Date.now() - 5_000).toISOString();
    db.prepare("INSERT INTO run (id, thread_id, bot_id, engine, status, started_at) VALUES ('r1', ?, ?, 'fake', 'done', ?)").run(threadId, botId, at);
    put(path.join(chat, 'report.md'), 'Ready');
    await library.runEnded({ threadId, runId: 'r1' });
    expect(await ask('library.list', { find: 'ready' })).toMatchObject({ items: [{ name: 'report.md', botId, threadId }] });
    await library.recover();
    db.prepare("INSERT INTO run (id, thread_id, bot_id, engine, status, started_at) VALUES ('r2', ?, ?, 'fake', 'running', ?)").run(threadId, botId, new Date(Date.now() + 1).toISOString());
    const late = put(path.join(chat, 'cut short.md'), 'Halfway');
    utimesSync(late, new Date(Date.now() + 1_000), new Date(Date.now() + 1_000));
    await make().recover();
    expect(await ask('library.list', { find: 'halfway' })).toMatchObject({ items: [{ name: 'cut short.md', botId, threadId }] });
    const log = vi.fn();
    library = make({ log, folderFor: () => { throw new Error('no folder'); } });
    await expect(library.runEnded({ threadId, runId: 'r1' })).resolves.toBeUndefined();
    expect(log).toHaveBeenCalledWith(expect.objectContaining({ event: 'library-watch-failed' }));
  });

  it('prints the words of a document for a look, and says why not', async () => {
    await documents.call('documents__write', { path: 'plan.docx', title: 'Plan', blocks: [{ kind: 'paragraph', text: 'Pack' }] });
    const id = documents.delivered()[0]?.id ?? '';
    const words = { title: 'Plan', blocks: [{ kind: 'table', header: ['A'], rows: [['1']] }] };
    expect(await ask('documents.preview', { id, words })).toEqual({ url: expect.stringMatching(/^app:\/\/majarra\/frames\/.+\.pdf$/) });
    expect(await ask('documents.preview', { id, words: { ...words, title: 'خطة' } })).toEqual({ problem: 'pdf_latin' });
    await expect(ask('documents.preview', { id: NOBODY, words })).rejects.toBeInstanceOf(NotFoundError);
  });
});

describe('the folders', () => {
  const list = (root: string, at = '') => ask('folder.list', { root, path: at });

  it('are the chat\'s, the workspace and those the person added', async () => {
    expect(await ask('folder.roots', { threadId })).toEqual({ roots: [{ id: `chat:${threadId}`, name: 'project', removable: false }, { id: 'work', name: 'workspace', removable: false }] });
    picked = [added];
    const { roots } = (await ask('folder.add', {})) as { roots: { id: string; name: string; removable: boolean }[] };
    // The chat's folder stays in the list, and a folder is not added twice.
    expect(roots.map((r) => [r.name, r.removable])).toEqual([['project', false], ['workspace', false], ['photos', true]]);
    expect(await ask('folder.add', {})).toEqual({ roots });
    put(path.join(added, 'a.pdf'));
    const id = roots[2]?.id ?? '';
    expect(await list(id)).toMatchObject({ ok: true, entries: [{ name: 'a.pdf', opens: true }] });
    expect(await ask('folder.remove', { id })).toEqual({ roots: roots.slice(0, 2) });
    expect(await list(id)).toEqual({ ok: false, problem: 'gone' });
    expect(existsSync(added)).toBe(true);
    chat = work;
    expect(await ask('folder.roots', { threadId })).toEqual({ roots: roots.slice(1, 2) });
    expect(await ask('folder.roots', { threadId: null })).toEqual({ roots: roots.slice(1, 2) });
  });

  it('show folders first, then files by name, with what can be opened', async () => {
    put(path.join(work, 'b10.md'), '12345');
    put(path.join(work, 'b2.zip'));
    put(path.join(work, 'sub', 'c.md'));
    put(path.join(work, '.env'));
    put(path.join(work, 'worktrees', 'other', 'theirs.md'));
    const shown = (await list('work')) as { entries: { name: string }[] };
    expect(shown).toMatchObject({
      ok: true,
      more: false,
      entries: [{ name: 'sub', folder: true, bytes: null, opens: false }, { name: 'b2.zip', opens: false }, { name: 'b10.md', folder: false, bytes: 5, opens: true }],
    });
    expect(await list('work', 'sub')).toMatchObject({ ok: true, entries: [{ name: 'c.md' }] });
    for (let i = 0; i < 1001; i++) writeFileSync(path.join(chat, `f${String(i)}`), '');
    const many = (await list(`chat:${threadId}`)) as { entries: unknown[]; more: boolean };
    expect([many.entries.length, many.more]).toEqual([1000, true]);
  });

  it('refuse a way out, a link out, a hidden file, another chat\'s copy and an unknown root', async () => {
    put(path.join(base, 'secret.md'));
    put(path.join(work, '.env'));
    put(path.join(work, 'worktrees', 'other', 'theirs.md'));
    symlinkSync(base, path.join(work, 'out'));
    for (const at of ['..', '../project', 'out', 'out/secret.md', path.join(base, 'secret.md')]) expect(await list('work', at), at).toEqual({ ok: false, problem: 'outside' });
    for (const at of ['.env', 'worktrees', 'worktrees/other', 'nothing']) expect(await list('work', at), at).toEqual({ ok: false, problem: 'gone' });
    for (const root of [NOBODY, `chat:${NOBODY}`]) expect(await list(root), root).toEqual({ ok: false, problem: 'gone' });
    expect(((await list('work')) as { entries: unknown[] }).entries).toEqual([]);
    put(path.join(work, 'a.md'));
    expect(await list('work', 'a.md')).toEqual({ ok: false, problem: 'unreadable' });
  });

  it('rename a file and a folder, and the library and the sheets follow', async () => {
    const file = put(path.join(work, 'sub', 'plan.md'));
    const id = await remember(file);
    const act = (at: string, name: string) => ask('folder.act', { root: 'work', path: at, action: 'rename', name });
    expect(await act('sub/plan.md', 'trip.md')).toEqual({ ok: true });
    expect(await act('sub', 'Trips')).toEqual({ ok: true });
    expect(library.store.get(id)).toMatchObject({ name: 'trip.md', ref: path.join(work, 'Trips', 'trip.md') });
    expect(moved).toHaveBeenLastCalledWith(path.join(work, 'sub'), path.join(work, 'Trips'));
    put(path.join(work, 'other.md'), 'mine');
    expect(await act('Trips/trip.md', 'trip.md')).toEqual({ ok: true });
    expect(await act('other.md', 'Trips')).toEqual({ ok: false, problem: 'taken' });
    for (const name of ['../x.md', 'a/b', 'a\\b', '..', '.hidden', 'con', 'NUL.txt', 'a:b', 'end.', 'a\u0007b']) expect(await act('other.md', name), name).toEqual({ ok: false, problem: 'bad_name' });
    open = [path.join(work, 'other.md')];
    expect(await act('other.md', 'new.md')).toEqual({ ok: false, problem: 'in_use' });
    expect(readFileSync(path.join(work, 'other.md'), 'utf8')).toBe('mine');
  });

  it('bin and reveal what is there, never the folder itself', async () => {
    const file = put(path.join(work, 'plan.md'));
    await remember(file);
    const act = (at: string, action: string) => ask('folder.act', { root: 'work', path: at, action });
    expect(await act('plan.md', 'reveal')).toEqual({ ok: true });
    expect(reveal).toHaveBeenCalledWith(file);
    for (const at of ['.', './', 'plan.md/..', '../project']) expect(await act(at, 'trash'), at).toMatchObject({ ok: false });
    open = [file];
    expect(await act('plan.md', 'trash')).toEqual({ ok: false, problem: 'in_use' });
    expect(trash).not.toHaveBeenCalled();
    open = [];
    expect(await act('plan.md', 'trash')).toEqual({ ok: true });
    expect(library.store.list().items).toEqual([]);
    trash.mockRejectedValueOnce(new Error('locked'));
    put(file);
    expect(await act('plan.md', 'trash')).toEqual({ ok: false, problem: 'in_use' });
  });
});

describe('the unsaved edits of a renamed sheet', () => {
  it('go with the file', () => {
    const drafts = new DraftStore(db);
    // As the system writes its paths: with a backslash on Windows.
    const [old, now] = [path.join('/a', 'one.xlsx'), path.join('/b', 'one.xlsx')];
    drafts.put(old, { path: path.join('/A', 'One.xlsx'), baseHash: 'a'.repeat(64), draft: '[]' });
    drafts.moved({ path: path.sep + 'A', key: path.sep + 'a' }, { path: path.sep + 'B', key: path.sep + 'b' });
    expect(drafts.get(old)).toBeNull();
    expect(drafts.get(now)).toMatchObject({ path: path.join('/B', 'One.xlsx') });
  });
});

describe('the channels', () => {
  const notYet = (c: string) => () => Promise.reject(new NotImplementedError(c));

  it('answer not ready yet without their part', async () => {
    const handlers = sheetHandlers(notYet) as unknown as Record<string, () => Promise<unknown>>;
    for (const channel of [...Object.keys(sheetRequestSchemas), ...Object.keys(libraryRequestSchemas)]) await expect(handlers[channel]?.(), channel).rejects.toBeInstanceOf(NotImplementedError);
  });

  it('go to the spreadsheets each by its own name', async () => {
    const answer = (name: string) => () => Promise.resolve(name);
    const names = ['create', 'rows', 'edit', 'undo', 'view', 'values', 'find', 'save', 'resolve', 'close'];
    const sheets = { ...Object.fromEntries(names.map((n) => [n, answer(n)])), exportTable: answer('export') } as unknown as SheetService;
    const handlers = sheetHandlers(notYet, { sheets }) as unknown as Record<string, () => Promise<unknown>>;
    for (const channel of Object.keys(sheetRequestSchemas)) expect(await handlers[channel]?.()).toBe(channel.slice('sheets.'.length));
    await expect(handlers['library.list']?.()).rejects.toBeInstanceOf(NotImplementedError);
  });
});
