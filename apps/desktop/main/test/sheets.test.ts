/** Sheets Task 6 and 7: spreadsheets on the disk, for the person and the bots, on one open book. */
import { existsSync, readdirSync } from 'node:fs';
import * as disk from 'node:fs/promises';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { documentHolds, inspectDocument, SheetTools } from '@majarra/core';
import { type SheetBookView, sheetResponseSchemas } from '@majarra/shared';
import { NotFoundError } from '../src/ipc-router.js';
import { sha256, SheetOriginals } from '../src/sheet-originals.js';
import type { SheetService } from '../src/sheets.js';
import { BOT, CHAT, onDisk, set, Setup, workbook } from './sheets-setup.js';

let at: Setup;
let sheets: SheetService;
beforeEach(() => {
  at = new Setup();
  sheets = at.service();
});
afterEach(() => at.close());

const START = [['Rent', 900], ['Food', 300], ['Total', { f: 'SUM(B1:B2)' }]];
const budget = (dir?: string) => at.opened(sheets, 'budget.xlsx', workbook(START), dir);
const type = async (book: SheetBookView, cells: Parameters<typeof set>[0], sheet?: string): Promise<SheetBookView> => {
  const made = await sheets.edit({ token: book.token, base: book.rev, ops: [set(cells, sheet)] });
  if (!made.ok) throw new Error(made.detail ?? made.problem);
  return made.book;
};
const tool = (name: string, args: Record<string, unknown>, threadId = CHAT) => new SheetTools(sheets.desk).call(`sheets__${name}`, args, undefined, { threadId });
const originals = () => (existsSync(path.join(at.base, 'originals')) ? readdirSync(path.join(at.base, 'originals')).filter((n) => n !== 'index.json') : []);

describe('one file is one book', () => {
  it('gives the same book however the file is named, and tells every window what changed', async () => {
    const { file, book } = await budget();
    await disk.symlink(at.work, path.join(at.base, 'link'), process.platform === 'win32' ? 'junction' : 'dir');
    expect((await at.open(sheets, path.join(at.base, 'link', 'budget.xlsx'))).token).toBe(book.token);
    const after = await type(book, { B1: 950 });
    expect(after).toMatchObject({ dirty: true, draftKept: true, savesAs: false, readOnly: false });
    expect(after.rev).toBeGreaterThan(book.rev);
    expect(at.sent.at(-1)).toMatchObject({ kind: 'book', token: book.token, by: null, touched: 1, book: { rev: after.rev } });
    expect((await at.cells(sheets, book.token))[2]).toEqual(['Total', '1250']);
    expect(onDisk(file)[0]).toEqual(['Rent', 900]);
    await sheets.close({ token: book.token });
    expect((await at.cells(sheets, book.token))[0]).toEqual(['Rent', '950']);
    await sheets.close({ token: book.token });
    await expect(at.cells(sheets, book.token)).rejects.toBeInstanceOf(NotFoundError);
    expect(await sheets.edit({ token: book.token, base: 0, ops: [set({ A1: 1 })] })).toEqual({ ok: false, problem: 'gone' });
  });

  it('makes edits that come at once one after the other', async () => {
    const { book } = await budget();
    const made = await Promise.all([
      sheets.edit({ token: book.token, base: book.rev, ops: [set({ B1: 1 })] }),
      sheets.edit({ token: book.token, base: book.rev, ops: [set({ B2: 2 })] }),
      sheets.save({ token: book.token }),
    ]);
    expect(made.map((m) => m.ok)).toEqual([true, true, true]);
    expect((await at.cells(sheets, book.token)).map((r) => r[1])).toEqual(['1', '2', '3']);
  });

  it('says why a file does not open', async () => {
    const why = async (name: string, bytes: string | null) => {
      const file = path.join(at.work, name);
      if (bytes !== null) await disk.writeFile(file, bytes);
      const opened = await sheets.openPath(file, null);
      return opened.ok ? 'ok' : opened.problem;
    };
    expect([await why('a.xlsx', null), await why('b.xlsx', 'no'), await why('c.docx', 'no'), await why('d.csv', 'a,b')]).toEqual(['gone', 'unreadable', 'not_supported', 'ok']);
  });

  it('makes a spreadsheet in the folder of the chat, or one with no file yet', async () => {
    const one = await sheets.create({ threadId: CHAT, name: 'Trip: plan?' });
    const two = await sheets.create({ threadId: CHAT, name: 'Trip: plan?' });
    expect([one.book.name, two.book.name, one.book.savesAs]).toEqual(['Trip plan.xlsx', 'Trip plan 2.xlsx', false]);
    expect(existsSync(path.join(at.work, 'Trip plan 2.xlsx'))).toBe(true);
    const loose = await sheets.create({ threadId: null, name: 'Ideas' });
    expect(loose.book).toMatchObject({ name: 'Ideas.xlsx', savesAs: true });
    const typed = await type(loose.book, { A1: 'x' }, 'Sheet1');
    expect(typed).toMatchObject({ dirty: true, draftKept: false });
    expect(await sheets.save({ token: typed.token })).toEqual({ ok: false, problem: 'canceled' });
    at.chosen = path.join(at.documents, 'mine');
    expect(await sheets.save({ token: typed.token })).toMatchObject({ ok: true, book: { token: typed.token, name: 'mine.xlsx', savesAs: false, dirty: false } });
    expect(onDisk(path.join(at.documents, 'mine.xlsx'), 'Sheet1')).toEqual([['x']]);
  });
});

describe('a sort on a sheet with two lists', () => {
  const TWO = [['Item', 'Price'], ['Oak', 30], ['Ash', 10], ['Elm', 20], [], ['Income', 'Amount'], ['Salary', 7], ['Rent', 5]];
  const sort = { op: 'sort' as const, sheet: 'One', col: 2, dir: 'asc' as const };
  it('takes the one the person clicked, says which rows, and undo and Save leave the other alone', async () => {
    const { file, book } = await at.opened(sheets, 'two.xlsx', workbook(TWO));
    const made = await sheets.edit({ token: book.token, base: book.rev, ops: [{ ...sort, row: 3 }] });
    expect(sheetResponseSchemas['sheets.edit'].safeParse(made).error).toBeUndefined();
    expect(made).toMatchObject({ ok: true, sorted: [{ range: 'A2:B4', beside: false }] });
    const sorted = [['Item', 'Price'], ['Ash', 10], ['Elm', 20], ['Oak', 30], [], ['Income', 'Amount'], ['Salary', 7], ['Rent', 5]];
    await sheets.save({ token: book.token });
    expect(onDisk(file)).toEqual(sorted);
    await sheets.undo({ token: book.token });
    await sheets.save({ token: book.token });
    expect(onDisk(file)).toEqual(TWO);
  });
  it('is refused for a bot that names only the column, and done when it names a row', async () => {
    const { file } = await at.opened(sheets, 'two.xlsx', workbook(TWO));
    const none = await tool('edit', { path: 'two.xlsx', ops: [{ ...sort, header: true }] });
    expect(none).toEqual({ isError: true, text: 'Nothing was changed: Column B runs through more than one list: A1:B4 and A6:B8. Choose a cell in the one to sort. A sort names its list by "row", the number of any row in it.' });
    expect(onDisk(file)).toEqual(TWO);
    expect((await tool('edit', { path: 'two.xlsx', ops: [{ ...sort, row: 7, header: true }] })).text).toContain('Only A7:B8 was sorted. The rest of the sheet stayed where it was. The file is saved.');
    expect(onDisk(file)).toEqual([...TWO.slice(0, 6), ['Rent', 5], ['Salary', 7]]);
  });
});

describe('looking for words', () => {
  it('finds them in the sheet as it shows now, and has nothing to say about a book that is not open', async () => {
    const { book } = await budget();
    const find = { sheet: 'One', view: null, find: '1200', row: 1, col: 1, way: 'here' as const };
    expect(await sheets.find({ token: book.token, ...find })).toEqual({ total: 1, hit: { row: 3, col: 2, nth: 1 } });
    await type(book, { B1: 950 });
    expect(await sheets.find({ token: book.token, ...find })).toEqual({ total: 0, hit: null });
    await sheets.close({ token: book.token });
    await expect(sheets.find({ token: BOT, ...find })).rejects.toBeInstanceOf(NotFoundError);
  });
});

describe('Save', () => {
  it('writes into the file that is there and keeps the original', async () => {
    const { file, book } = await budget();
    await disk.chmod(file, 0o640);
    const before = await disk.readFile(file);
    const { ino, mode } = await disk.stat(file);
    const edited = await type(book, { B1: 950 });
    expect(await sheets.save({ token: book.token })).toMatchObject({ ok: true, book: { dirty: false, draftKept: false } });
    expect(onDisk(file)).toEqual([['Rent', 950], ['Food', 300], ['Total', 1250]]);
    expect(await disk.stat(file)).toMatchObject({ ino, mode });
    await sheets.edit({ token: book.token, base: edited.rev, ops: [set({ B1: 960 })] });
    await sheets.save({ token: book.token });
    expect(originals()).toHaveLength(1);
    expect(await sheets.resolve({ token: book.token, action: 'original' })).toMatchObject({ ok: true, book: { dirty: false } });
    expect((await disk.readFile(file)).equals(before)).toBe(true);
    expect((await at.cells(sheets, book.token))[0]).toEqual(['Rent', '900']);
  });

  it('writes nothing when nothing changed', async () => {
    const { file, book } = await budget();
    const { mtimeMs } = await disk.stat(file);
    expect(await sheets.save({ token: book.token })).toMatchObject({ ok: true });
    expect((await disk.stat(file)).mtimeMs).toBe(mtimeMs);
    expect(originals()).toEqual([]);
    expect(await sheets.resolve({ token: book.token, action: 'original' })).toMatchObject({ ok: false, problem: 'bad_op' });
  });

  it('says that the file is open in another program', async () => {
    const { file, book } = await budget();
    const before = await disk.readFile(file);
    await type(book, { B1: 950 });
    at.fs.open = () => Promise.reject(Object.assign(new Error('busy'), { code: 'EBUSY' }));
    expect(await sheets.save({ token: book.token })).toEqual({ ok: false, problem: 'open_elsewhere', detail: 'It is open in another program. Close it there, or save a copy.' });
    expect((await disk.readFile(file)).equals(before)).toBe(true);
    expect((await at.cells(sheets, book.token))[0]).toEqual(['Rent', '950']);
    at.fs = {};
    expect(await sheets.save({ token: book.token })).toMatchObject({ ok: true });
  });

  it('puts the original back when the disk is full halfway', async () => {
    const { file, book } = await budget();
    const before = await disk.readFile(file);
    await type(book, { A9: 'x'.repeat(5_000) });
    let writes = 0;
    at.fs.open = (async (...args: Parameters<typeof disk.open>) => {
      const real = await disk.open(...args);
      return new Proxy(real, {
        get(of, key) {
          if (key === 'write')
            return async (bytes: Uint8Array, from: number, length: number, position: number) => {
              writes++;
              if (writes === 1) return of.write(bytes, from, Math.min(100, length), position);
              if (writes === 2) throw Object.assign(new Error('full'), { code: 'ENOSPC' });
              return of.write(bytes, from, length, position);
            };
          const value: unknown = Reflect.get(of, key, of);
          return typeof value === 'function' ? (value.bind(of) as unknown) : value;
        },
      });
    }) as typeof disk.open;
    expect(await sheets.save({ token: book.token })).toEqual({ ok: false, problem: 'unwritable', detail: 'The disk is full. The file is as it was before.' });
    expect(writes).toBeGreaterThan(2);
    expect((await disk.readFile(file)).equals(before)).toBe(true);
    expect((await at.cells(sheets, book.token))[8]?.[0]).toHaveLength(1_000);
  });

  it('writes nothing when the file was swapped for a link', async () => {
    const { file, book } = await budget();
    const other = path.join(at.documents, 'other.xlsx');
    await disk.copyFile(file, other);
    await type(book, { B1: 950 });
    await disk.rm(file);
    await disk.symlink(other, file);
    const saved = await sheets.save({ token: book.token });
    expect(saved).toMatchObject({ ok: false, problem: 'unwritable' });
    expect(onDisk(other)[0]).toEqual(['Rent', 900]);
  });

  it('saves a copy, and a CSV as an Excel file with numbers', async () => {
    const { file, book } = await at.opened(sheets, 'sold.csv', 'Month,Sold\nMay,12\n');
    await type(book, { B2: '15' }, 'sold');
    at.chosen = path.join(at.documents, 'sold.xls');
    expect(await sheets.save({ token: book.token, as: true })).toMatchObject({ ok: false, problem: 'not_supported' });
    at.chosen = path.join(at.documents, 'sold.xlsx');
    const saved = await sheets.save({ token: book.token, as: true });
    expect(saved).toMatchObject({ ok: true, book: { token: book.token, name: 'sold.xlsx', kind: 'xlsx', dirty: false } });
    expect(onDisk(at.chosen, 'sold')).toEqual([['Month', 'Sold'], ['May', 15]]);
    expect(await disk.readFile(file, 'utf8')).toBe('Month,Sold\nMay,12\n');
    expect(await at.open(sheets, file)).toMatchObject({ dirty: false, draftKept: false });
    expect(at.asked?.defaultPath).toBe(file);
    expect(await sheets.save({ token: (await at.open(sheets, file)).token, as: true })).toMatchObject({ ok: false, problem: 'busy' });
  });
});

describe('a file that another program changed', () => {
  it('is not written over: its changes come under the edits, and the next save writes both', async () => {
    const { file, book } = await budget();
    await type(book, { B1: 950 });
    await disk.writeFile(file, workbook([['Rent', 900], ['Food', 310], ['Total', { f: 'SUM(B1:B2)' }]]));
    const saved = await sheets.save({ token: book.token });
    expect(saved).toMatchObject({ ok: false, problem: 'changed' });
    expect(onDisk(file)[0]).toEqual(['Rent', 900]);
    expect((await at.cells(sheets, book.token)).map((r) => r[1])).toEqual(['950', '310', '1260']);
    expect(await sheets.save({ token: book.token })).toMatchObject({ ok: true });
    expect(onDisk(file)).toEqual([['Rent', 950], ['Food', 310], ['Total', 1260]]);
  });

  it('is not written over when only its bytes tell', async () => {
    const { file, book } = await at.opened(sheets, 'sold.csv', 'May,12\n');
    await type(book, { A1: 'June' }, 'sold');
    const { atime, mtime } = await disk.stat(file);
    await disk.writeFile(file, 'May,13\n');
    await disk.utimes(file, atime, mtime);
    expect(await sheets.save({ token: book.token })).toMatchObject({ ok: false, problem: 'changed' });
    expect(await disk.readFile(file, 'utf8')).toBe('May,13\n');
  });

  it('is read again while nothing waits to be saved', async () => {
    const { file, book } = await budget();
    await disk.writeFile(file, workbook([['Rent', 1]]));
    await sheets.look();
    expect(at.sent.at(-1)).toMatchObject({ by: null, book: { dirty: false, tabs: [{ rows: 1 }] } });
    expect(await at.cells(sheets, book.token)).toEqual([['Rent', '1']]);
  });

  it('waits for a choice when rows moved here', async () => {
    const { file, book } = await budget();
    await sheets.edit({ token: book.token, base: book.rev, ops: [{ op: 'insert', sheet: 'One', axis: 'row', at: 1, count: 1 }] });
    await disk.writeFile(file, workbook([['Rent', 1]]));
    await sheets.look();
    expect(await sheets.save({ token: book.token })).toEqual({ ok: false, problem: 'changed', detail: 'The file changed on the disk. Save a copy, or use the new file.' });
    expect(onDisk(file)).toEqual([['Rent', 1]]);
    const used = await sheets.resolve({ token: book.token, action: 'discard' });
    expect(used).toMatchObject({ ok: true, book: { dirty: false, draftKept: false } });
    expect(await at.cells(sheets, book.token)).toEqual([['Rent', '1']]);
    if (used.ok) await type(used.book, { B1: 2 });
    expect(await sheets.save({ token: book.token })).toMatchObject({ ok: true });
  });
});

describe('edits that were not saved', () => {
  it('are there again after a restart', async () => {
    const { file, book } = await budget();
    await type(book, { B1: 950 });
    await sheets.dispose();
    sheets = at.service();
    const again = await at.open(sheets, file);
    expect(again).toMatchObject({ dirty: true, draftKept: true });
    expect((await at.cells(sheets, again.token)).map((r) => r[1])).toEqual(['950', '300', '1250']);
  });

  it('are offered and not made when the file changed since', async () => {
    const { file, book } = await budget();
    await type(book, { B1: 950 });
    await sheets.dispose();
    await disk.writeFile(file, workbook([['Rent', 1], ['Food', 2]]));
    sheets = at.service();
    const again = await at.open(sheets, file);
    expect(again).toMatchObject({ dirty: false, draftKept: true });
    expect((await at.cells(sheets, again.token))[0]).toEqual(['Rent', '1']);
    expect(await sheets.edit({ token: again.token, base: again.rev, ops: [set({ A1: 1 })] })).toMatchObject({ ok: false, problem: 'bad_op' });
    expect(await sheets.resolve({ token: again.token, action: 'mine' })).toMatchObject({ ok: true, book: { dirty: true, draftKept: true } });
    expect((await at.cells(sheets, again.token)).map((r) => r[1])).toEqual(['950', '2']);
    expect(await sheets.resolve({ token: again.token, action: 'discard' })).toMatchObject({ ok: true, book: { dirty: false, draftKept: false } });
  });

  it('come back when the worker ends: a read is asked again, an edit answers that it is busy', async () => {
    const { book } = await budget();
    const { rev } = await type(book, { B1: 950 });
    let left = 1;
    at.before = (step) => {
      if (step === 'rows' && left-- > 0) throw at.lose();
    };
    expect((await at.cells(sheets, book.token)).map((r) => r[1])).toEqual(['950', '300', '1250']);
    const { book: now } = at.sent.at(-1) as { book: SheetBookView };
    expect(now).toMatchObject({ dirty: true });
    expect(now.rev).toBeGreaterThan(rev);
    expect(await sheets.edit({ token: book.token, base: rev, ops: [set({ B2: 1 })] })).toEqual({ ok: false, problem: 'changed' });
    left = 1;
    at.before = (step) => {
      if (step === 'edit' && left-- > 0) throw at.lose();
    };
    const edit = { token: book.token, base: now.rev, ops: [set({ B2: 1 })] };
    expect(await sheets.edit(edit)).toEqual({ ok: false, problem: 'busy' });
    expect((await at.cells(sheets, book.token)).map((r) => r[1])).toEqual(['950', '300', '1250']);
    // A book that was opened again counts on from where the window is.
    const { rev: later } = (at.sent.at(-1) as { book: SheetBookView }).book;
    const moved = await sheets.edit({ token: book.token, base: later, ops: [{ op: 'insert', sheet: 'One', axis: 'row', at: 1, count: 1 }] });
    expect(moved).toMatchObject({ ok: true, book: { moves: [{ own: true }] } });
    expect(moved.ok && moved.book.moves[0]?.rev).toBe(moved.ok && moved.book.rev);
  });
});

describe('a bot on a file in the folder of its chat', () => {
  it('writes, reads and proves a file', async () => {
    const made = await tool('write', { path: 'q3/costs.xlsx', sheets: [{ name: 'One', header: ['Item', 'Cost'], rows: [['Rent', 900], ['Twice', { f: 'B2*2' }]] }] });
    expect(made).toMatchObject({ isError: false, text: expect.stringContaining('"path": "q3/costs.xlsx"') as string });
    const file = path.join(at.work, 'q3/costs.xlsx');
    const check = inspectDocument(await disk.readFile(file), 'xlsx');
    expect(check.ok && documentHolds(check.text, 'Twice 1800')).toBe(true);
    expect((await tool('read', { path: 'q3/costs.xlsx' })).text).toContain('3\tTwice\t1800');
    expect((await tool('read', {})).text).toContain('"q3/costs.xlsx"');
    expect(at.remembered).toEqual([{ path: file, botId: BOT, threadId: CHAT }]);
  });

  it('may not leave the folder or write over a file it did not ask to replace', async () => {
    await disk.writeFile(path.join(at.documents, 'private.xlsx'), workbook([['x']]));
    await disk.symlink(at.documents, path.join(at.work, 'linked'), process.platform === 'win32' ? 'junction' : 'dir');
    const sheet = { name: 'One', rows: [[1]] };
    for (const to of ['../x.xlsx', 'linked/x.xlsx', path.join(at.documents, 'x.xlsx')]) expect(await tool('write', { path: to, sheets: [sheet] })).toMatchObject({ isError: true });
    for (const from of ['../documents/private.xlsx', 'linked/private.xlsx', '../documents/none.xlsx']) {
      expect((await tool('read', { path: from })).text).toContain('outside');
      expect((await tool('edit', { path: from, ops: [set({ A1: 2 })] })).text).toContain('outside');
    }
    expect(readdirSync(at.documents)).toEqual(['private.xlsx']);
    await disk.writeFile(path.join(at.work, 'a.xlsx'), workbook([['old']]));
    expect((await tool('write', { path: 'a.xlsx', sheets: [sheet] })).text).toContain('replace');
    expect(onDisk(path.join(at.work, 'a.xlsx'))).toEqual([['old']]);
    expect(await tool('write', { path: 'a.xlsx', replace: true, sheets: [sheet] })).toMatchObject({ isError: false });
    expect(onDisk(path.join(at.work, 'a.xlsx'))).toEqual([[1]]);
    expect(originals()).toHaveLength(1);
    expect(await tool('write', { path: 'b.xlsx', sheets: [{ name: 'One', csv: '../documents/x.csv' }] })).toMatchObject({ isError: true });
  });

  it("leaves another chat's copy in the shared folder alone", async () => {
    const theirs = path.join(at.work, 'worktrees', 'other');
    await disk.mkdir(theirs, { recursive: true });
    await disk.writeFile(path.join(theirs, 'x.xlsx'), workbook(START));
    await disk.writeFile(path.join(theirs, 'x.csv'), 'a,b');
    const sheet = { name: 'One', rows: [[1]] };
    for (const [name, args] of [
      ['read', { path: 'worktrees/other/x.xlsx', sheet: 'One' }],
      ['edit', { path: 'worktrees/other/x.xlsx', ops: [set({ B1: 1 })] }],
      ['write', { path: 'worktrees/other/x.xlsx', replace: true, sheets: [sheet] }],
      ['write', { path: 'worktrees/other/new.xlsx', sheets: [sheet] }],
      ['write', { path: 'mine.xlsx', sheets: [{ name: 'One', csv: 'worktrees/other/x.csv' }] }],
    ] as const)
      expect(await tool(name, args), name).toMatchObject({ isError: true, text: expect.stringMatching(/outside|in the folder of this chat/) as string });
    expect(onDisk(path.join(theirs, 'x.xlsx'))[0]).toEqual(['Rent', 900]);
    // The chat that works in that copy does.
    at.folder = theirs;
    expect(await tool('edit', { path: 'x.xlsx', ops: [set({ B1: 1 })] })).toMatchObject({ isError: false });
  });

  it('edits the file at once and leaves what the person typed in place', async () => {
    const { file, book } = await budget();
    await type(book, { B1: 950 });
    const edited = await tool('edit', { path: 'budget.xlsx', ops: [{ op: 'insert', sheet: 'One', axis: 'row', at: 1, count: 1 }, set({ A1: 'Costs', B3: 310 })] });
    expect(edited).toMatchObject({ isError: false, text: expect.stringContaining('The file is saved') as string });
    expect(onDisk(file)).toEqual([['Costs'], ['Rent', 900], ['Food', 310], ['Total', 1210]]);
    expect((await at.cells(sheets, book.token)).map((r) => r[1])).toEqual([null, '950', '310', '1260']);
    const told = at.sent.at(-1) as { book: SheetBookView };
    expect(told).toMatchObject({ kind: 'book', by: BOT, batch: expect.any(String) as string });
    // Where the window's own place went, in the window's own numbers.
    expect(told.book.moves).toEqual([{ rev: told.book.rev, sheet: 'One', own: false, lines: [{ op: 'insert', axis: 'row', at: 1, count: 1 }] }]);
    expect(told.book).toMatchObject({ undo: true, redo: false });
    await tool('edit', { path: 'budget.xlsx', ops: [set({ B2: 999 })] });
    expect(at.sent.at(-1)).toMatchObject({ book: { clashes: [{ at: 'B2', mine: '950', theirs: '999' }] } });
    expect(await sheets.resolve({ token: book.token, action: 'mine' })).toMatchObject({ ok: true });
    expect(await sheets.save({ token: book.token })).toMatchObject({ ok: true });
    expect(onDisk(file)[1]).toEqual(['Rent', 950]);
  });

  it('edits a closed file, and what the person had not saved in it stays kept', async () => {
    const { file, book } = await budget();
    await type(book, { B1: 950 });
    await sheets.close({ token: book.token });
    await tool('edit', { path: 'budget.xlsx', ops: [set({ B2: 310 })] });
    expect(onDisk(file).map((r) => r[1])).toEqual([900, 310, 1210]);
    const again = await at.open(sheets, file);
    expect(again).toMatchObject({ dirty: true, draftKept: true });
    expect((await at.cells(sheets, again.token)).map((r) => r[1])).toEqual(['950', '310', '1260']);
  });

  it('changes nothing when the disk says no', async () => {
    const { file, book } = await budget();
    at.fs.open = () => Promise.reject(Object.assign(new Error('busy'), { code: 'EBUSY' }));
    expect(await tool('edit', { path: 'budget.xlsx', ops: [set({ B1: 1 })] })).toMatchObject({ isError: true });
    expect(onDisk(file)[0]).toEqual(['Rent', 900]);
    expect((await at.cells(sheets, book.token))[0]).toEqual(['Rent', '900']);
  });

  it('writes nothing in a CSV that Excel would run', async () => {
    await disk.writeFile(path.join(at.work, 'a.csv'), 'Name,Sum\n');
    await tool('edit', { path: 'a.csv', ops: [{ op: 'append', sheet: 'a', rows: [["=cmd|' /C calc'!A0", -5], ['/etc/passwd', '+1']] }] });
    expect(await disk.readFile(path.join(at.work, 'a.csv'), 'utf8')).toBe("Name,Sum\n'=cmd|' /C calc'!A0,-5\n/etc/passwd,+1\n");
  });

  it('is offered nothing when the chat works on another machine', async () => {
    at.folder = null;
    expect(await new SheetTools(sheets.desk).list({ threadId: CHAT })).toEqual([]);
    expect(await tool('read', {})).toMatchObject({ isError: true });
  });
});

describe('a bot on a file outside its folder', () => {
  it('reaches it only while it is open in its chat, and the person saves', async () => {
    const { file, book } = await budget(at.documents);
    const other = '7d9f7c62-6f5b-4e0e-9f43-0d6c5b1f1a11';
    expect(await tool('read', { book: book.token }, other)).toMatchObject({ isError: true });
    expect((await tool('read', {})).text).toContain(book.token);
    const edited = await tool('edit', { book: book.token, ops: [set({ B2: 310 })] });
    expect(edited.text).toContain('not saved yet');
    expect(edited.text).not.toContain('"kind"');
    expect(onDisk(file)[1]).toEqual(['Food', 300]);
    expect(at.sent.at(-1)).toMatchObject({ by: BOT, touched: 1, book: { dirty: true } });
    expect(at.remembered).toEqual([]);
    const batch = at.sent.at(-1) as { batch: string };
    expect(await sheets.undo({ token: book.token, botBatch: batch.batch })).toMatchObject({ ok: true, book: { dirty: false } });
    await sheets.close({ token: book.token });
    expect(await tool('edit', { book: book.token, ops: [set({ B2: 310 })] })).toMatchObject({ isError: true });
  });

  it('saves at once while God mode covers the chat, with the original kept', async () => {
    const { file, book } = await budget(at.documents);
    at.covers = true;
    expect((await tool('edit', { book: book.token, ops: [set({ B2: 310 })] })).text).toContain('The file is saved.');
    expect(onDisk(file)[1]).toEqual(['Food', 310]);
    expect(originals()).toHaveLength(1);
    expect((await tool('read', { path: '../documents/none.xlsx' })).text).toContain('outside');
  });
});

describe('a table saved as a file', () => {
  it('goes in the workspace and the library, and Excel runs nothing in it', async () => {
    const table = { name: 'Sales: May', columns: ['Name', 'Sum'], rows: [['=1+1', 2], [{ f: 'B2*2' }, null]], as: 'csv' as const };
    expect(await sheets.exportTable(table)).toEqual({ ok: true, libraryId: CHAT });
    expect(await disk.readFile(path.join(at.work, 'exports/Sales May.csv'), 'utf8')).toBe("\ufeffName,Sum\r\n'=1+1,2\r\n'=B2*2,\r\n");
    expect(await sheets.exportTable({ ...table, as: 'xlsx' })).toMatchObject({ ok: true });
    expect(onDisk(path.join(at.work, 'exports/Sales May.xlsx'), 'Sales  May')).toEqual([['Name', 'Sum'], ['=1+1', 2], [4]]);
    expect(await sheets.exportTable({ ...table, rows: [[{ f: 'WEBSERVICE("https://a.example")' }]], as: 'xlsx' })).toMatchObject({ ok: false, problem: 'bad_op' });
    expect(await sheets.table(path.join(at.work, 'exports/Sales May.xlsx'), {})).toEqual({ columns: ['Name', 'Sum'], rows: [['=1+1', 2], [4, null]] });
    expect(await sheets.words(path.join(at.work, 'exports/Sales May.xlsx'), 100)).toContain('=1+1');
  });
});

/** Files opened on the disk with `write` replaced. */
const writing = (write: (of: disk.FileHandle, bytes: Uint8Array, from: number, length: number, position: number) => Promise<unknown>): Pick<typeof disk, 'open'> => ({
  open: (async (...args: Parameters<typeof disk.open>) => {
    const real = await disk.open(...args);
    return new Proxy(real, {
      get(of, key) {
        if (key === 'write') return (...a: [Uint8Array, number, number, number]) => write(of, ...a);
        const value: unknown = Reflect.get(of, key, of);
        return typeof value === 'function' ? (value.bind(of) as unknown) : value;
      },
    });
  }) as typeof disk.open,
});
const NOISE = Array.from({ length: 3_000 }, (_, n) => [`row ${String(n)} ${String((n * 7_919) % 104_729)}`, n]);

describe('two writers of one file', () => {
  it('take turns, and each that hears it worked had its bytes on the disk', async () => {
    for (let round = 0; round < 12; round++) {
      const name = `both${String(round)}.xlsx`;
      const { file, book } = await at.opened(sheets, name, workbook(START));
      await type(book, { B1: 950 });
      let open = 0;
      let most = 0;
      const slow = writing(async (of, ...a) => {
        await new Promise((r) => setTimeout(r, (round * 3) % 7));
        return of.write(...a);
      });
      at.fs.open = (async (...args: Parameters<typeof disk.open>) => {
        const handle = await slow.open(...args);
        most = Math.max(most, ++open);
        const close = handle.close.bind(handle);
        handle.close = () => ((open -= 1), close());
        return handle;
      }) as typeof disk.open;
      const save = async () => {
        if (round % 2 === 1) await new Promise((r) => setTimeout(r, round));
        return sheets.save({ token: book.token });
      };
      const [saved, wrote] = await Promise.all([save(), tool('write', { path: name, replace: true, sheets: [{ name: 'One', rows: [['new']] }] })]);
      at.fs = {};
      expect(most).toBe(1);
      expect(wrote).toMatchObject({ isError: false });
      if (!saved.ok) expect(saved.problem).toBe('changed');
      expect([[['new']], [['Rent', 950], ['Food', 300], ['Total', 1250]]]).toContainEqual(onDisk(file));
      if (!saved.ok) expect(onDisk(file)).toEqual([['new']]);
    }
  });
});

describe('a write that ends halfway', () => {
  const fails = () => {
    let writes = 0;
    return writing((of, bytes, from, length, position) => {
      writes++;
      if (writes === 1) return of.write(bytes, from, Math.min(2_000, length), position);
      return Promise.reject(Object.assign(new Error('full'), { code: 'ENOSPC' }));
    });
  };

  it('goes back to the original, also when the file could not be put back', async () => {
    const { file, book } = await budget();
    const before = await disk.readFile(file);
    await type(book, { A9: 'x'.repeat(5_000) });
    at.fs = fails();
    expect(await sheets.save({ token: book.token })).toEqual({ ok: false, problem: 'unwritable', detail: 'The disk is full. The file is damaged. Use Go back to the original.' });
    expect((await disk.readFile(file)).equals(before)).toBe(false);
    // Still full: it says so and keeps what it has.
    expect(await sheets.resolve({ token: book.token, action: 'original' })).toMatchObject({ ok: false, problem: 'unwritable' });
    at.fs = {};
    expect(await sheets.resolve({ token: book.token, action: 'original' })).toMatchObject({ ok: true, book: { dirty: false } });
    expect((await disk.readFile(file)).equals(before)).toBe(true);
  });

  it('saves again once there is room, and never keeps the damaged file as the original', async () => {
    const { file, book } = await budget();
    const before = await disk.readFile(file);
    await type(book, { B1: 950, A9: 'x'.repeat(5_000) });
    at.fs = fails();
    await sheets.save({ token: book.token });
    at.fs = {};
    await sheets.look();
    expect(await sheets.save({ token: book.token })).toMatchObject({ ok: true });
    expect(onDisk(file)[0]).toEqual(['Rent', 950]);
    expect(originals()).toHaveLength(1);
    expect(await sheets.resolve({ token: book.token, action: 'original' })).toMatchObject({ ok: true });
    expect((await disk.readFile(file)).equals(before)).toBe(true);
  });

  /** The app ends while a file is being written: that write never comes back, and a new service starts. */
  const killed = async (book: SheetBookView, upTo: number): Promise<void> => {
    let stopped = (): void => undefined;
    const reached = new Promise<void>((resolve) => (stopped = resolve));
    at.fs = writing(async (of, bytes, from, length, position) => {
      await of.write(bytes, from, Math.min(upTo, length), position);
      stopped();
      return new Promise(() => undefined);
    });
    void sheets.save({ token: book.token });
    await reached;
    at.fs = {};
    at.services.splice(0);
    at.lose();
    sheets = at.service();
  };

  it.each([
    ['xlsx', () => workbook(NOISE), 9_000],
    ['csv', () => NOISE.map((r) => r.join(',')).join('\n'), 9_000],
  ] as const)('by the end of the app: the %s is as it was, with the edits still to save', async (ending, bytes, upTo) => {
    const { file, book } = await at.opened(sheets, `big.${ending}`, bytes());
    const before = await disk.readFile(file);
    const sheet = book.tabs[0]?.name ?? '';
    await type(book, { A1: 'Changed' }, sheet);
    expect(await sheets.save({ token: book.token })).toMatchObject({ ok: true });
    const saved = await disk.readFile(file);
    await type(book, { A1: 'Changed again', A2: 'y'.repeat(200) }, sheet);
    await killed(book, upTo);
    expect((await disk.readFile(file)).equals(saved)).toBe(false);
    const again = await at.open(sheets, file);
    expect(again).toMatchObject({ dirty: true });
    expect((await disk.readFile(file)).equals(saved)).toBe(true);
    expect((await at.cells(sheets, again.token, sheet))[0]?.[0]).toBe('Changed again');
    expect(await sheets.resolve({ token: again.token, action: 'original' })).toMatchObject({ ok: true });
    expect((await disk.readFile(file)).equals(before)).toBe(true);
    expect(originals()).toHaveLength(1);
  });

  it("after the last byte: the write counts as Majarra's own, and the original stays the first", async () => {
    const { file, book } = await at.opened(sheets, 'big.xlsx', workbook(NOISE));
    const before = await disk.readFile(file);
    await type(book, { B2: 'done' });
    const next = new SheetOriginals(path.join(at.base, 'originals'));
    next.wrote = () => new Promise(() => undefined);
    // The app ends after the bytes are there and before that is written down.
    const old = at.service({ originals: next });
    const { token } = await at.open(old, file);
    await old.edit({ token, base: 0, ops: [set({ B2: 'done' })] });
    void old.save({ token });
    await vi.waitFor(async () => expect(onDisk(file)[1]?.[1]).toBe('done'), 5_000);
    at.services.splice(0);
    at.lose();
    sheets = at.service();
    const again = await at.open(sheets, file);
    expect(onDisk(file)[1]?.[1]).toBe('done');
    expect(await sheets.resolve({ token: again.token, action: 'original' })).toMatchObject({ ok: true });
    expect((await disk.readFile(file)).equals(before)).toBe(true);
  });

  it('is left alone when another program wrote the file since', async () => {
    const { file, book } = await at.opened(sheets, 'big.xlsx', workbook(NOISE));
    await type(book, { A1: 'Changed' });
    await killed(book, 9_000);
    const theirs = workbook([['Theirs']]);
    await disk.writeFile(file, theirs);
    await at.open(sheets, file);
    expect((await disk.readFile(file)).equals(Buffer.from(theirs))).toBe(true);
  });
});

describe('the originals', () => {
  it('and the unsaved edits follow a file that is renamed with its folder', async () => {
    const dir = path.join(at.work, 'old');
    await disk.mkdir(dir);
    const { book } = await budget(dir);
    expect(await sheets.save({ token: (await type(book, { B1: 950 })).token })).toMatchObject({ ok: true });
    await type(book, { B2: 111 });
    // The app starts again: nothing is open.
    await sheets.dispose();
    at.lose();
    sheets = at.service();
    await disk.rename(dir, path.join(at.work, 'new'));
    await sheets.moved(dir, path.join(at.work, 'new'));
    const again = await at.open(sheets, path.join(at.work, 'new', 'budget.xlsx'));
    expect((await at.cells(sheets, again.token)).slice(0, 2)).toEqual([['Rent', '950'], ['Food', '111']]);
    expect(await sheets.resolve({ token: again.token, action: 'original' })).toMatchObject({ ok: true });
    expect((await at.cells(sheets, again.token)).slice(0, 2)).toEqual([['Rent', '900'], ['Food', '300']]);
  });

  it('keep the newest that fit, and a new one after another program wrote', async () => {
    const kept = new SheetOriginals(path.join(at.base, 'few'), { files: 2, bytes: 100 });
    const bytes = (n: number, fill: number) => new Uint8Array(n).fill(fill);
    const keep = async (key: string, before: Uint8Array) => {
      await kept.begin(key, 'xlsx', before, bytes(1, 9));
      await kept.wrote(key, sha256(bytes(1, 9)));
    };
    await keep('a', bytes(10, 1));
    await keep('b', bytes(10, 2));
    await keep('b', bytes(10, 3));
    expect(await kept.get('b')).toEqual(Buffer.from(bytes(10, 3)));
    await keep('c', bytes(10, 4));
    expect([await kept.get('a'), (await kept.get('b'))?.byteLength]).toEqual([null, 10]);
    await keep('d', bytes(200, 5));
    const again = new SheetOriginals(path.join(at.base, 'few'), { files: 2, bytes: 100 });
    expect([await again.get('c'), (await again.get('d'))?.byteLength]).toEqual([null, 200]);
    expect(readdirSync(path.join(at.base, 'few'))).toHaveLength(2);
  });

  it('leave nothing behind when one of the two cannot be kept', async () => {
    const dir = path.join(at.base, 'full');
    const kept = new SheetOriginals(dir);
    await expect(kept.begin('a', 'xlsx', new Uint8Array(10), null as never)).rejects.toThrow();
    expect(readdirSync(dir)).toEqual([]);
  });
});
