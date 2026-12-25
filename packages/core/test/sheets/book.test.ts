import { describe, expect, it } from 'vitest';
import { type CellIn, type SheetOp, sheetBookSchema, sheetResponseSchemas } from '@majarra/shared';
import { newWorkbook, SheetBook } from '../../src/index.js';
import { bytesOf, calculator, cell, cellAt, fixtureNames, hand, libreOffice, open, rows, seeded, set, sheetBook, shownAt, SOFFICE } from './helpers.js';

const BOT = '5b0c7c62-6f5b-4e0e-9f43-0d6c5b1f1a11';
const BATCH = '0d0f8f6e-1c58-4a35-8a3b-7d0a2f6f9c01';
const ID = '0d0f8f6e-1c58-4a35-8a3b-7d0a2f6f9c02';
const book = (data: (string | number | boolean | null | { f: string })[][]): SheetBook => sheetBook(newWorkbook([{ name: 'One', rows: data }]));
const column = (of: SheetBook, letter: string, count: number): string[] => Array.from({ length: count }, (_, i) => shownAt(of, 'One', `${letter}${String(i + 1)}`));
const person = (of: SheetBook, ...ops: SheetOp[]) => {
  const done = of.edit(ops, null);
  if (!done.ok) throw new Error(done.detail ?? done.problem);
  return done;
};
const row = (kind: 'insert' | 'delete', at: number, count = 1): SheetOp => ({ op: kind, sheet: 'One', axis: 'row', at, count });

describe('one open book', () => {
  it.each(fixtureNames)('answers for %s what the app expects', (name) => {
    const of = sheetBook(bytesOf(name), name);
    const check = () => {
      sheetBookSchema.parse({ ...of.info(), token: BATCH, rev: of.rev, savesAs: false, readOnly: false, draftKept: false });
      for (const tab of of.info().tabs) sheetResponseSchemas['sheets.rows'].parse(of.rows({ sheet: tab.name, view: null, from: 1, count: 200, col: 1, cols: 60 }));
    };
    check();
    of.settle();
    check();
    expect(of.dirty).toBe(false);
    expect(of.pending()).toEqual([]);
  });

  it('gives a page of rows, and only the ones there are', () => {
    const of = book([[1, 'two'], [null, true]]);
    expect(of.rows({ sheet: 'one', view: null, from: 1, count: 200, col: 1, cols: 3 })).toEqual({
      rev: 0,
      total: 2,
      rows: [
        { n: 1, cells: [{ t: '1', k: 'n' }, { t: 'two', k: 's' }, null] },
        { n: 2, cells: [null, { t: 'TRUE', k: 'b' }, null] },
      ],
    });
    expect(of.rows({ sheet: 'Two', view: null, from: 1, count: 1, col: 1, cols: 1 })).toBeNull();
  });

  it('says what to edit when the cell shows something else', () => {
    const of = book([[0.256, 46027, 46027.5, 1234.5, 'a']]);
    person(of, { op: 'format', sheet: 'One', range: 'A1', format: 'percent' }, { op: 'format', sheet: 'One', range: 'B1:C1', format: 'date' }, { op: 'format', sheet: 'One', range: 'D1', format: 'money', currency: 'EUR', bold: true });
    expect(['A1', 'B1', 'C1', 'D1', 'E1'].map((at) => cellAt(of, 'One', at)?.v)).toEqual(['0.256', undefined, '2026-01-05 12:00', '1234.5', undefined]);
    expect([shownAt(of, 'One', 'B1'), cellAt(of, 'One', 'D1')?.b]).toEqual(['2026-01-05', true]);
  });

  it('takes edits, works out what follows from them and undoes them one by one', () => {
    const of = book([[1, { f: 'SUM(A1:A3)' }], [2], [3]]);
    expect(shownAt(of, 'One', 'B1')).toBe('6');
    expect(person(of, set('One', { A1: 10, A2: 20 })).touched).toBe(2);
    expect([shownAt(of, 'One', 'B1'), of.dirty]).toEqual(['33', true]);
    person(of, row('insert', 1));
    expect(cellAt(of, 'One', 'B2')).toEqual({ t: '33', k: 'n', f: 'SUM(A2:A4)' });
    expect(of.undo()).toMatchObject({ ok: true });
    expect(of.undo()).toMatchObject({ ok: true });
    expect([shownAt(of, 'One', 'B1'), of.dirty]).toEqual(['6', false]);
    expect(of.undo()).toMatchObject({ ok: false, problem: 'bad_op' });
    of.undo({ redo: true });
    of.undo({ redo: true });
    expect(shownAt(of, 'One', 'B2')).toBe('33');
    expect(of.undo({ redo: true })).toMatchObject({ ok: false, problem: 'bad_op' });
  });

  it('raises its revision with every change, and refuses an edit made before rows moved', () => {
    const of = book([[1], [2]]);
    const base = of.rev;
    person(of, set('One', { A1: 5 }));
    expect(of.rev).toBeGreaterThan(base);
    expect(of.edit([set('One', { A2: 6 })], null, { base })).toMatchObject({ ok: true });
    person(of, { op: 'addSheet', name: 'Two' });
    expect(of.edit([set('One', { A2: 7 })], null, { base })).toMatchObject({ ok: true });
    person(of, row('insert', 1));
    expect(of.edit([set('One', { A2: 8 })], null, { base })).toMatchObject({ ok: false, problem: 'changed' });
    expect(column(of, 'A', 3)).toEqual(['', '5', '7']);
  });

  it('says how lines moved and by whose hand, so that a window can follow them', () => {
    const of = book([[1], [2], [3]]);
    of.edit([set('One', { A1: 9 })], BOT, { batch: BATCH });
    expect(of.info().moves).toEqual([]);
    of.edit([row('insert', 2, 2), { op: 'move', sheet: 'One', axis: 'row', from: 1, count: 1, to: 3 }], BOT, { batch: ID });
    const theirs = { rev: of.rev, sheet: 'One', own: false, lines: [{ op: 'insert', axis: 'row', at: 2, count: 2 }, { op: 'move', axis: 'row', from: 1, count: 1, to: 3 }] };
    expect(of.info().moves).toEqual([theirs]);
    person(of, row('delete', 5));
    expect(of.info().moves.at(-1)).toEqual({ rev: of.rev, sheet: 'One', own: true, lines: [{ op: 'delete', axis: 'row', at: 5, count: 1 }] });
    of.undo();
    expect(of.info().moves.at(-1)).toMatchObject({ own: true, lines: [{ op: 'insert', at: 5 }] });
    person(of, set('One', { A1: 7 }));
    of.undo({ batch: ID });
    expect(of.info().moves.at(-1)).toEqual({ rev: of.rev, sheet: 'One', own: false, lines: [{ op: 'move', axis: 'row', from: 2, count: 1, to: 1 }, { op: 'delete', axis: 'row', at: 2, count: 2 }] });
    of.edit([{ op: 'sort', sheet: 'one', col: 1, dir: 'desc', header: false }], BOT);
    expect(of.info().moves.at(-1)).toEqual({ rev: of.rev, sheet: 'One', own: false, lines: null });
    for (let i = 0; i < 30; i++) of.edit([row('insert', 1)], BOT);
    expect(of.info().moves).toHaveLength(20);
    expect(of.info().moves.at(-1)?.rev).toBe(of.rev);
  });

  it('says how lines moved when a bot changed the file under unsaved edits', () => {
    const of = book([[1], [2]]);
    person(of, set('One', { A2: 5 }));
    expect(of.prepare([row('insert', 1)], BOT, BATCH)).toMatchObject({ ok: true });
    of.commit();
    expect(of.info().moves).toEqual([{ rev: of.rev, sheet: 'One', own: false, lines: [{ op: 'insert', axis: 'row', at: 1, count: 1 }] }]);
    expect(column(of, 'A', 3)).toEqual(['', '1', '5']);
  });

  it('says whether the person has something to undo and to do again, whatever the bots did', () => {
    const of = book([[1]]);
    const steps = () => [of.info().undo, of.info().redo];
    of.edit([set('One', { A2: 2 })], BOT, { batch: BATCH });
    expect(steps()).toEqual([false, false]);
    person(of, set('One', { A1: 5 }));
    expect(steps()).toEqual([true, false]);
    of.undo();
    expect(steps()).toEqual([false, true]);
    of.undo({ redo: true });
    expect(steps()).toEqual([true, false]);
  });

  it('finds the cells that show some words, round and round, and in a filtered list by their place there', () => {
    const of = book([['Item', 'Who'], ['Rent', 'Ann'], ['Boxes', 'Rentals'], ['Ads', { f: 'A2' }]]);
    const find = (row: number, col: number, way: 'here' | 'next' | 'back', view: string | null = null, words = 'rent') => of.find({ sheet: 'one', view, find: words, row, col, way });
    expect(find(1, 1, 'here')).toEqual({ total: 3, hit: { row: 2, col: 1, nth: 1 } });
    expect(find(2, 1, 'here')?.hit).toEqual({ row: 2, col: 1, nth: 1 });
    expect(find(2, 1, 'next')?.hit).toEqual({ row: 3, col: 2, nth: 2 });
    expect(find(4, 2, 'next')?.hit).toEqual({ row: 2, col: 1, nth: 1 });
    expect(find(2, 1, 'back')?.hit).toEqual({ row: 4, col: 2, nth: 3 });
    const list = of.view('One', [{ col: 1, values: ['Boxes', 'Ads'] }]);
    expect(find(1, 1, 'here', list?.view)).toEqual({ total: 2, hit: { row: 2, col: 2, nth: 1 } });
    person(of, set('One', { A2: 'Lease' }));
    expect(find(1, 1, 'here')).toEqual({ total: 1, hit: { row: 3, col: 2, nth: 1 } });
    expect(find(1, 1, 'here', null, 'nobody')).toEqual({ total: 0, hit: null });
    expect(of.find({ sheet: 'Two', view: null, find: 'a', row: 1, col: 1, way: 'here' })).toBeNull();
  });

  it('keeps the rows of a filtered list while its cells are changed, until it is filtered again', () => {
    const of = book([['Item'], ['Rent'], ['Boxes'], ['Ads']]);
    const view = of.view('One', [{ col: 1, values: ['Boxes', 'Ads'] }])?.view ?? null;
    const list = () => of.rows({ sheet: 'One', view, from: 1, count: 10, col: 1, cols: 1 })?.rows.map((r) => r.n);
    person(of, set('One', { A3: 'Bags' }));
    expect(list()).toEqual([1, 3, 4]);
    of.edit([row('insert', 2)], BOT);
    expect(list()).toEqual([1, 5]);
  });

  it('changes nothing when one step of an edit is refused', () => {
    const of = book([[1, { f: 'A1*2' }]]);
    of.settle();
    const { rev } = of;
    expect(of.edit([set('One', { A1: 9 }), { op: 'deleteSheet', sheet: 'None' }], null)).toMatchObject({ ok: false });
    expect([of.rev, of.dirty, shownAt(of, 'One', 'B1')]).toEqual([rev, false, '2']);
  });

  it('refuses a formula that cannot be read, in words that fit', () => {
    const of = book([[1]]);
    const refused = of.edit([set('One', { B1: { f: `SUM(A1,,${'"x"&'.repeat(200)}` } })], null);
    sheetResponseSchemas['sheets.edit'].parse(refused);
    expect(refused).toMatchObject({ ok: false, problem: 'bad_op', detail: expect.stringContaining('The formula in B1 cannot be read') as string });
    expect(of.dirty).toBe(false);
  });

  it('takes a formula only Excel can work out, and says that its result is not here yet', () => {
    const of = book([[1]]);
    person(of, set('One', { B1: { f: 'AGGREGATE(9,6,A1:A1)' } }));
    expect(cellAt(of, 'One', 'B1')).toEqual({ t: '', k: 's', f: 'AGGREGATE(9,6,A1:A1)', m: 'stale', x: { word: 'AGGREGATE', kind: 'excel' } });
    expect(cell(open(of.bytes()), 'One', 'B1')).toMatchObject({ k: 'z', f: '_xlfn.AGGREGATE(9,6,A1:A1)' });
  });

  it('marks a value from the file as out of date only when something it uses changed', () => {
    const of = sheetBook(
      hand(
        rows(
          '<row r="1"><c r="A1"><f>AGGREGATE(9,6,C1:C2)</f><v>40</v></c><c r="B1"><f>AGGREGATE(9,6,D1:D2)+A1</f><v>50</v></c><c r="C1"><v>1</v></c><c r="D1"><f>E1*2</f><v>4</v></c><c r="E1"><v>2</v></c><c r="F1"><f>B1*2</f><v>100</v></c></row>',
        ),
      ),
    );
    of.settle();
    const marks = () => ['A1', 'B1', 'F1'].map((at) => cellAt(of, 'One', at)?.m);
    expect(marks()).toEqual(['kept', 'kept', undefined]);
    person(of, set('One', { H1: 1 }));
    expect(marks()).toEqual(['kept', 'kept', undefined]);
    person(of, set('One', { E1: 3 }));
    expect(marks()).toEqual(['kept', 'stale', 'stale']);
    of.undo();
    expect(marks()).toEqual(['kept', 'kept', undefined]);
    person(of, set('One', { C1: 3 }));
    expect(marks()).toEqual(['stale', 'stale', 'stale']);
    expect([shownAt(of, 'One', 'A1'), shownAt(of, 'One', 'F1')]).toEqual(['40', '100']);
    const saved = open(of.bytes());
    expect(cell(saved, 'One', 'A1')).toMatchObject({ v: 40 });
    expect(saved.unsettled).toBe(false);
  });

  it('says of every total that uses such a value that it is out of date, however far away', () => {
    const cells = '<c r="A1"><v>1</v></c><c r="B1"><v>2</v></c><c r="C1"><f>AGGREGATE(9,6,A1:B1)</f><v>3</v></c><c r="D1"><f>C1*2</f><v>6</v></c><c r="E1"><f>SUM(C1:D1)</f><v>9</v></c><c r="F1"><f>A1+B1</f><v>3</v></c>';
    const of = sheetBook(hand(rows(`<row r="1">${cells}</row><row r="2"><c r="A2"><f>A3+1</f><v>11</v></c></row><row r="3"><c r="A3"><f>E1+1</f><v>10</v></c><c r="B3"><f>SUM(B:B)</f><v>2</v></c></row>`)));
    of.settle();
    const marks = () => ['C1', 'D1', 'E1', 'F1', 'A2', 'A3'].map((at) => cellAt(of, 'One', at)?.m);
    expect(marks()).toEqual(['kept', undefined, undefined, undefined, undefined, undefined]);
    person(of, set('One', { A1: 100 }));
    expect(marks()).toEqual(['stale', 'stale', 'stale', undefined, 'stale', 'stale']);
    expect(shownAt(of, 'One', 'F1')).toBe('102');
    expect(of.text(1000).split('\n').slice(0, 2)).toEqual(['100\t2\t3 (out of date)\t6 (out of date)\t9 (out of date)\t102', '11 (out of date)']);
    person(of, set('One', { D1: 7 }));
    expect(marks()).toEqual(['stale', undefined, 'stale', undefined, 'stale', 'stale']);
    person(of, set('One', { C1: 102 }));
    expect(marks()).toEqual([undefined, undefined, undefined, undefined, undefined, undefined]);
    person(of, set('One', { G1: { f: 'AGGREGATE(9,6,A1:B1)' }, H1: { f: 'G1+1' } }));
    expect(['G1', 'H1'].map((at) => cellAt(of, 'One', at)?.m)).toEqual(['stale', 'stale']);
    of.undo();
    of.undo();
    expect(marks()).toEqual(['stale', undefined, 'stale', undefined, 'stale', 'stale']);
  });

  it('never saves an error of its own over a value of the file', () => {
    const of = sheetBook(bytesOf('FormulaEvalTestData_Copy.xlsx'), 'FormulaEvalTestData_Copy.xlsx');
    const before = open(bytesOf('FormulaEvalTestData_Copy.xlsx'));
    const sheet = of.info().tabs[0]?.name ?? '';
    person(of, set(sheet, { AZ1: 1 }));
    const after = open(of.bytes());
    let compared = 0;
    for (const old of before.sheets) {
      old.rows.each((r, n) => {
        for (const was of r.cells) {
          if (was.f === null || was.k === 'e' || was.k === 'z') continue;
          compared++;
          expect(`${old.name} ${String(n)} ${String(was.c)} ${String(after.cell(old.name, n, was.c)?.k)}`).toBe(`${old.name} ${String(n)} ${String(was.c)} ${was.k}`);
        }
      });
    }
    expect(compared).toBeGreaterThan(700);
  });

  it('saves results that a program without a calculator can read', () => {
    const of = book([[2, { f: 'A1*3' }, { f: 'A1&"x"' }, { f: 'A1>1' }]]);
    person(of, set('One', { A1: 5 }));
    const saved = open(of.bytes());
    expect(['B1', 'C1', 'D1'].map((at) => cell(saved, 'One', at)?.v)).toEqual([15, '5x', true]);
  });

  it('is clean after saving, can still undo past the save, and tells its unsaved edits as edits', () => {
    const of = book([[1], [2]]);
    person(of, set('One', { A1: 5 }));
    expect(of.pending()).toEqual([set('One', { A1: 5 })]);
    of.saved();
    expect([of.dirty, of.pending()]).toEqual([false, []]);
    of.undo();
    expect([of.dirty, shownAt(of, 'One', 'A1')]).toEqual([true, '1']);
    expect(of.pending()).toEqual([set('One', { A1: 1 })]);
    person(of, row('insert', 1));
    of.saved();
    of.undo();
    expect(of.pending()).toBeNull();
  });

  it('comes back from its pending edits after a restart', () => {
    const start = newWorkbook([{ name: 'One', rows: [[1, { f: 'A1+1' }], [2]] }]);
    const of = sheetBook(start);
    person(of, set('One', { A1: 7, C3: 'new' }), row('insert', 1));
    person(of, { op: 'sort', sheet: 'One', col: 1, row: 2, dir: 'asc', header: false });
    expect(column(of, 'A', 3)).toEqual(['', '2', '7']);
    const again = sheetBook(start);
    person(again, ...(of.pending() ?? []));
    expect(open(again.bytes()).text(1e6)).toBe(open(of.bytes()).text(1e6));
  });

  it('undoes one change of a bot and keeps what the person did after it', () => {
    const of = book([[1], [2], [3]]);
    of.edit([set('One', { A1: 'bot', B1: 'bot too' })], BOT, { batch: BATCH });
    expect([cellAt(of, 'One', 'A1')?.m, cellAt(of, 'One', 'A2')?.m]).toEqual(['bot', undefined]);
    person(of, set('One', { A2: 'mine' }));
    expect(of.undo({ batch: BATCH })).toMatchObject({ ok: true, touched: 2 });
    expect([column(of, 'A', 3), shownAt(of, 'One', 'B1')]).toEqual([['1', 'mine', '3'], '']);
    expect(of.undo({ batch: BATCH })).toMatchObject({ ok: false, problem: 'bad_op' });
    of.undo();
    expect(column(of, 'A', 3)).toEqual(['1', '2', '3']);
  });

  it('undoes rows a bot put in, and finds the edits made below them', () => {
    const of = book([[1, { f: 'A3' }], [2], [3]]);
    of.edit([row('insert', 2, 2)], BOT, { batch: BATCH });
    person(of, set('One', { A5: 30, B5: { f: 'A5*2' } }));
    of.undo({ batch: BATCH });
    expect([column(of, 'A', 3), cellAt(of, 'One', 'B1')?.f, cellAt(of, 'One', 'B3')]).toEqual([['1', '2', '30'], 'A3', { t: '60', k: 'n', f: 'A3*2' }]);
  });

  it("takes back the person's last edit under a bot's later one", () => {
    const of = book([[1], [2]]);
    person(of, set('One', { A1: 'mine' }));
    of.edit([row('insert', 1), set('One', { B1: 'title' })], BOT, { batch: BATCH });
    expect(of.undo()).toMatchObject({ ok: true });
    expect([column(of, 'A', 3), shownAt(of, 'One', 'B1')]).toEqual([['', '1', '2'], 'title']);
  });

  it('does not take back alone what later edits build on', () => {
    const of = book([[3], [1], [2]]);
    of.edit([{ op: 'sort', sheet: 'One', col: 1, dir: 'asc', header: false }], BOT, { batch: BATCH });
    person(of, set('One', { A1: 9 }));
    expect(of.undo({ batch: BATCH })).toMatchObject({ ok: false, problem: 'changed' });
    expect(column(of, 'A', 3)).toEqual(['9', '2', '3']);
  });

  it('drops every unsaved edit when asked', () => {
    const of = book([[1]]);
    person(of, set('One', { A1: 2 }));
    of.saved();
    person(of, set('One', { A1: 3 }));
    person(of, row('insert', 1));
    expect(of.discard()).toMatchObject({ ok: true });
    expect([of.dirty, shownAt(of, 'One', 'A1')]).toEqual([false, '2']);
    of.undo();
    expect(shownAt(of, 'One', 'A1')).toBe('1');
  });

  it('starts a new workbook, and opens a CSV without a calculator', () => {
    const made = SheetBook.create('New.xlsx', calculator);
    person(made, set('Sheet1', { A1: 1, A2: { f: 'A1+1' } }));
    expect(open(made.bytes()).text(100)).toContain('2');
    const csv = sheetBook(Buffer.from('a;b\n1;=1+1\n'), 'list.csv');
    expect(csv.settle()).toBe(false);
    expect([shownAt(csv, csv.info().tabs[0]?.name ?? '', 'B2'), csv.info().notes]).toEqual(['=1+1', ['csv_no_formulas']]);
  });

  it.skipIf(!SOFFICE)('shows what LibreOffice shows after edits of two hands', () => {
    const of = sheetBook(bytesOf('libreoffice.xlsx'), 'libreoffice.xlsx');
    person(of, { op: 'addSheet', name: 'Sums' });
    person(of, {
      op: 'append',
      sheet: 'Sums',
      rows: [
        [3, 'pear', { f: 'A1*TAX2025' }, { f: 'IF(A1>2,"","low")' }],
        [1.5, 'apple', { f: "SUM('Costs 2026'!A1:F40)" }, { f: 'VLOOKUP("pear",B1:C3,2,FALSE)' }],
        [2, 'fig', { f: 'SUMPRODUCT(A1:A3*2)' }, { f: 'COUNTA(Kinds[])' }],
        [null, null, { f: 'DATE(2026,2,30)-DATE(2026,1,1)' }, { f: 'TEXT(A2/7,"0.000")&"|"&UPPER(B2)' }],
        [null, null, { f: 'INDEX(A1:A3,MATCH("fig",B1:B3,0))' }, { f: '1/0' }],
      ],
    });
    of.edit([{ op: 'insert', sheet: 'Sums', axis: 'row', at: 2, count: 1 }, { op: 'sort', sheet: 'Plan', col: 1, dir: 'desc', header: true }], BOT, { batch: BATCH });
    person(of, { op: 'insert', sheet: 'Costs 2026', axis: 'row', at: 2, count: 1 });
    const tabs = of.info().tabs;
    const theirs = libreOffice(of.bytes(), 'xlsx', tabs.findIndex((t) => t.name === 'Sums') + 1);
    const ours = of.rows({ sheet: 'Sums', view: null, from: 1, count: 6, col: 1, cols: 4 })?.rows.map((r) => r.cells.map((c) => c?.t ?? '')) ?? [];
    const near = (text: string) => (/^-?[\d.]+$/.test(text) ? Number(text).toPrecision(8) : text);
    expect(ours.map((r) => r.map(near))).toEqual(theirs.slice(0, 6).map((r) => [0, 1, 2, 3].map((i) => near(r[i] ?? ''))));
    expect(ours.flat().filter(Boolean).length).toBeGreaterThan(12);
  });

  // LibreOffice 24.2 has no XLOOKUP, and gives a date its own format.
  it('works out XLOOKUP and a day past the end of its month', () => {
    const of = book([[3, 'pear'], [2, 'fig'], [{ f: 'XLOOKUP("fig",B1:B2,A1:A2)' }, { f: 'DATE(2026,2,30)' }]]);
    expect([shownAt(of, 'One', 'A3'), shownAt(of, 'One', 'B3')]).toEqual(['2', '46083']);
  });

  it('undoes 200 edits of two hands back to the start', () => {
    const next = seeded(3);
    const of = book(Array.from({ length: 8 }, (_, i) => [i, `t${String(i)}`, { f: `A${String(i + 1)}*2` }]));
    of.settle();
    const start = of.text(1e6);
    const value = (): CellIn => (next(3) === 0 ? { f: `A${String(1 + next(8))}+1` } : next(50));
    for (let i = 0; i < 200; i++) {
      const pick = next(8);
      const op: SheetOp = pick === 0 ? row('insert', 1 + next(8)) : pick === 1 ? row('delete', 1 + next(8)) : set('One', { [`${'ABC'[next(3)] ?? 'A'}${String(1 + next(8))}`]: value() });
      of.edit([op], null);
    }
    while (of.undo().ok);
    expect(of.text(1e6)).toBe(start);
    expect(of.dirty).toBe(false);
  });
});
