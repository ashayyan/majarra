import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { DatabaseSync } from 'node:sqlite';
import type { CellIn } from '@majarra/shared';
import { answerCall, BookHost, DraftStore, makeWorkbook, newWorkbook, openDatabase, readOut, runMigrations, tableCsv, tableOf } from '../../src/index.js';
import { apply, calculator, cell, open, set, sheetBook, shownAt } from './helpers.js';

const BOT = '5b0c7c62-6f5b-4e0e-9f43-0d6c5b1f1a11';
const BATCH = '0d0f8f6e-1c58-4a35-8a3b-7d0a2f6f9c01';
const file = (rows: CellIn[][]): Uint8Array => newWorkbook([{ name: 'One', rows }]);

describe('the open books', () => {
  const start = file([['Rent', 900], ['Food', 300], ['Total', { f: 'SUM(B1:B2)' }]]);

  it('makes the edits of a draft again, with the cells that waited for a choice', () => {
    const host = new BookHost(calculator);
    host.open('a', { name: 'a.xlsx', bytes: start, draft: null });
    expect(host.settle('a').draft).toBe('');
    host.edit('a', { ops: [set('One', { B1: 950, B2: 320 })], by: null });
    const ready = host.prepare('a', { ops: [set('One', { B1: 999 })], by: BOT, batch: BATCH });
    if (!ready.ok) throw new Error(ready.problem);
    const { draft, info } = host.commit('a');
    expect(info.clashes).toHaveLength(1);

    const again = host.open('b', { name: 'a.xlsx', bytes: ready.bytes, draft });
    if (!again.ok) throw new Error(again.problem);
    expect(again.draftRefused).toBe(false);
    expect(again.now.info.clashes).toEqual([{ sheet: 'One', at: 'B1', mine: '950', theirs: '999' }]);
    expect(again.now.draft).toBe(draft);
    const mine = host.resolve('b', { action: 'mine' });
    expect(mine).toMatchObject({ ok: true, touched: 1 });
    expect(cell(open(host.bytes('b')), 'One', 'B3')?.v).toBe(1270);
    host.dispose();
    expect(() => host.bytes('b')).toThrow('no such book');
  });

  it('tells a draft that is too long to keep from no draft', () => {
    const host = new BookHost(calculator);
    host.open('a', { name: 'a.xlsx', bytes: start, draft: null });
    const long = 'x'.repeat(30_000);
    const made = host.edit('a', { ops: [set('One', Object.fromEntries(Array.from({ length: 70 }, (_, i) => [`A${String(i + 1)}`, long])))], by: null });
    expect(made).toMatchObject({ ok: true, now: { draft: null } });
    host.dispose();
  });

  it('answers calls as messages, an unknown book with an error', () => {
    const host = new BookHost(calculator);
    expect(answerCall(host, { n: 1, step: 'open', id: 'a', ask: { name: 'a.xlsx', bytes: start, draft: null } })).toMatchObject({ n: 1, ok: true, answer: { ok: true, now: { rev: 0 } } });
    expect(answerCall(host, { n: 2, step: 'bytes', id: 'b', ask: undefined })).toEqual({ n: 2, ok: false, error: 'no such book' });
    host.dispose();
  });

  it('gives a CSV as an Excel file with its numbers as numbers', () => {
    const host = new BookHost(calculator);
    host.open('a', { name: 'sales.csv', bytes: Buffer.from('Month,Sold\nMay,12\nJune,"1,5"\n'), draft: null });
    host.edit('a', { ops: [set('sales', { B3: 7 })], by: null });
    const made = host.asExcel('a');
    if (!made.ok) throw new Error(made.problem);
    const book = open(made.bytes);
    expect([cell(book, 'sales', 'B2')?.v, cell(book, 'sales', 'B3')?.v]).toEqual([12, 7]);
    host.dispose();
  });
});

describe('drafts on disk', () => {
  let db: DatabaseSync;
  beforeEach(() => {
    db = openDatabase(':memory:');
    runMigrations(db);
  });
  afterEach(() => db.close());

  it('keeps one draft for each file', () => {
    const drafts = new DraftStore(db);
    const one = { path: 'C:\\A.xlsx', baseHash: 'a'.repeat(64), draft: '{"ops":[],"clashes":[]}' };
    drafts.put('c:\\a.xlsx', one);
    drafts.put('c:\\a.xlsx', { ...one, baseHash: 'b'.repeat(64) });
    expect(drafts.get('c:\\a.xlsx')).toEqual({ ...one, baseHash: 'b'.repeat(64) });
    drafts.remove('c:\\a.xlsx');
    expect(drafts.get('c:\\a.xlsx')).toBeNull();
  });
});

describe('a new Excel file', () => {
  it('has a header, column formats and formulas that are worked out', () => {
    const made = makeWorkbook(
      [
        { name: 'Costs', header: ['Item', 'Price', 'Due'], rows: [['Rent', 1200.5, { f: 'DATE(2026,1,5)' }], ['Total', { f: 'B2*2' }, null]], columns: [{}, { format: 'money', currency: 'EUR' }, { format: 'date' }] },
        { name: 'Sold', rows: [], csv: { name: 'x.csv', bytes: Buffer.from('a,b\n1,=2\n') } },
      ],
      calculator,
    );
    if (!made.ok) throw new Error(made.detail ?? made.problem);
    const book = sheetBook(made.bytes);
    expect(['B2', 'B3', 'C2'].map((at) => shownAt(book, 'Costs', at))).toEqual([expect.stringMatching(/1,200\.50/), expect.stringMatching(/2,401\.00/), expect.stringMatching(/2026/)]);
    expect(book.cells('Sold', { r1: 2, c1: 1, r2: 2, c2: 2 })).toEqual([[{ t: '1', v: 1, stale: false }, { t: '=2', v: '=2', stale: false }]]);
    book.dispose();
  });

  it.each([
    [[{ name: 'A', rows: [[1, { f: 'WEBSERVICE("https://a.example")' }]] }], 'B1'],
    [[{ name: 'A', rows: [[{ f: 'SUM(' }]] }], ''],
    [[{ name: 'A/B', rows: [] }], ''],
    [[{ name: 'A', rows: [] }, { name: 'a', rows: [] }], ''],
  ])('is not made from what Excel would not open or what leaves the file: %j', (sheets, said) => {
    const made = makeWorkbook(sheets, calculator);
    expect(made).toMatchObject({ ok: false, problem: 'bad_op' });
    expect(made.ok ? '' : made.detail).toContain(said);
  });
});

describe('a table as a CSV', () => {
  it('starts with the UTF-8 mark and runs nothing', () => {
    const text = Buffer.from(tableCsv(['Name', '=x'], [['a,b', -5], ['=1+1', { f: 'A1' }], ['-5', true], [null, '"q"']])).toString();
    expect(text).toBe("\ufeffName,'=x\r\n\"a,b\",-5\r\n'=1+1,'=A1\r\n-5,TRUE\r\n,\"\"\"q\"\"\"\r\n");
  });
});

describe('reading a sheet out', () => {
  const book = sheetBook(file([['Item', 'Price', 'Item'], ['Rent', 900, true], ['a\tb\nc', { f: 'B2*2' }, null]]));

  it('gives numbered rows as they show, or what is in each cell', () => {
    const shown = readOut(book, {});
    expect(shown.ok && shown.text).toContain('\tA\tB\tC\n1\tItem\tPrice\tItem\n2\tRent\t900\tTRUE\n3\ta b\\nc\t1800');
    const formulas = readOut(book, { range: 'B2:B3', show: 'formulas' });
    expect(formulas.ok && formulas.text).toContain('\tB\n2\t900\n3\t=B2*2');
    expect(readOut(book, { range: 'Z90:Z99' })).toMatchObject({ ok: true, text: expect.stringContaining('nothing in these cells') });
    expect(readOut(book, { sheet: 'Nope' })).toMatchObject({ ok: false, detail: expect.stringContaining('"One"') });
  });

  it('stops at the limit and names the rest', () => {
    const long = sheetBook(file(Array.from({ length: 1_000 }, (_, i) => [i + 1, 'x'.repeat(200)])));
    const read = readOut(long, {});
    if (!read.ok) throw new Error(read.detail);
    expect(read.text.length).toBeLessThan(40_300);
    const next = /Read A(\d+):B1000/.exec(read.text)?.[1];
    expect(read.text).toContain(`\n${String(Number(next) - 1)}\t${String(Number(next) - 1)}\t`);
    const wide = sheetBook(file([['x'.repeat(30_000), 'y'.repeat(30_000)]]));
    const cut = readOut(wide, {});
    expect(cut.ok && cut.text).toContain('fewer columns');
  });

  it('gives a board a table with one name for each column', () => {
    expect(tableOf(book, {})).toEqual({ columns: ['Item', 'Price', 'Item (2)'], rows: [['Rent', 900, 'TRUE'], ['a\tb\nc', 1800, null]] });
    expect(tableOf(book, { range: 'A1:B2' })?.rows).toEqual([['Rent', 900]]);
    expect(tableOf(book, { sheet: 'Nope' })).toBeNull();
    expect(tableOf(sheetBook(file([])), {})).toBeNull();
  });

  it('writes a date as its day', () => {
    const dated = sheetBook(apply(open(file([['Due'], [46_027]])), { op: 'format', sheet: 'One', range: 'A2', format: 'date' }).toBytes());
    expect(tableOf(dated, {})?.rows).toEqual([['2026-01-05']]);
  });
});
