import { describe, expect, it } from 'vitest';
import type { SheetOp } from '@majarra/shared';
import { newWorkbook, type SheetBook } from '../../src/index.js';
import { apply, cell, cellAt, hand, open, rows, seeded, set, sheetBook, shownAt } from './helpers.js';

const BOT = '5b0c7c62-6f5b-4e0e-9f43-0d6c5b1f1a11';
const BATCH = '0d0f8f6e-1c58-4a35-8a3b-7d0a2f6f9c01';
type Data = (string | number | boolean | null | { f: string })[][];
const file = (data: Data): Uint8Array => newWorkbook([{ name: 'One', rows: data }, { name: 'Two', rows: [['two']] }]);
const lines = (kind: 'insert' | 'delete', at: number, count = 1, axis: 'row' | 'col' = 'row'): SheetOp => ({ op: kind, sheet: 'One', axis, at, count });
const at = (of: SheetBook, ...cells: string[]): string[] => cells.map((c) => shownAt(of, 'One', c));

/** The bot's edit of the file, written to disk, under what the person has not saved. */
function bot(of: SheetBook, ...ops: SheetOp[]): Uint8Array {
  const ready = of.prepare(ops, BOT, BATCH);
  if (!ready.ok) throw new Error(ready.detail ?? ready.problem);
  expect(of.commit()).toBe(ready.touched);
  return ready.bytes;
}

describe('a bot edits the file under unsaved edits', () => {
  const start: Data = [['Rent', 900], ['Food', 300], ['Total', { f: 'SUM(B1:B2)' }]];

  it('keeps both when they changed other cells', () => {
    const of = sheetBook(file(start));
    of.edit([set('One', { B1: 950 })], null);
    const disk = open(bot(of, set('One', { B2: 310, C1: 'checked' })));
    expect(at(of, 'B1', 'B2', 'C1', 'B3')).toEqual(['950', '310', 'checked', '1,260'.replace(',', '')]);
    expect(of.info()).toMatchObject({ dirty: true, clashes: [] });
    expect([cell(disk, 'One', 'B1')?.v, cell(disk, 'One', 'B2')?.v, cell(disk, 'One', 'B3')?.v]).toEqual([900, 310, 1210]);
    expect([cellAt(of, 'One', 'B2')?.m, cellAt(of, 'One', 'B1')?.m]).toEqual(['bot', undefined]);
    expect(of.pending()).toEqual([set('One', { B1: 950 })]);
    of.undo();
    expect([at(of, 'B1', 'B2', 'B3'), of.dirty]).toEqual([['900', '310', '1210'], false]);
  });

  it('asks which value to keep when both changed the same cell', () => {
    const of = sheetBook(file(start));
    of.edit([set('One', { B1: 950, B2: 320 })], null);
    bot(of, set('One', { B1: 999 }));
    expect(of.info().clashes).toEqual([{ sheet: 'One', at: 'B1', mine: '950', theirs: '999' }]);
    expect(cellAt(of, 'One', 'B1')).toEqual({ t: '999', k: 'n', m: 'clash' });
    expect(at(of, 'B2', 'B3')).toEqual(['320', '1319']);
    expect(of.resolve('mine')).toMatchObject({ ok: true, touched: 1 });
    expect([at(of, 'B1', 'B3'), of.info().clashes]).toEqual([['950', '1270'], []]);
    of.undo();
    expect(of.info().clashes).toHaveLength(1);
    expect(of.resolve('theirs', [{ sheet: 'one', at: 'B1' }])).toMatchObject({ ok: true });
    expect([at(of, 'B1', 'B2'), of.info().clashes]).toEqual([['999', '320'], []]);
    expect(of.resolve('mine')).toMatchObject({ ok: false, problem: 'bad_op' });
  });

  it('asks nothing when both typed the same', () => {
    const of = sheetBook(file(start));
    of.edit([set('One', { B1: 950 })], null);
    bot(of, set('One', { B1: 950 }));
    expect([of.info().clashes, at(of, 'B1')]).toEqual([[], ['950']]);
  });

  it('settles a clash by typing over it, and saves theirs until then', () => {
    const of = sheetBook(file(start));
    of.edit([set('One', { B1: 950 })], null);
    bot(of, set('One', { B1: 999 }));
    expect(cell(open(of.bytes()), 'One', 'B1')?.v).toBe(999);
    of.edit([set('One', { B1: 970 })], null);
    expect([of.info().clashes, at(of, 'B1')]).toEqual([[], ['970']]);
  });

  it('moves the edits down when the bot put rows in above them', () => {
    const of = sheetBook(file(start));
    of.edit([set('One', { B2: 350, C3: { f: 'B2*2' } })], null);
    of.edit([{ op: 'format', sheet: 'One', range: 'B2', format: 'general', bold: true }], null);
    bot(of, lines('insert', 1, 2), set('One', { A1: 'Budget' }));
    expect(at(of, 'A1', 'A4', 'B4', 'B5', 'C5')).toEqual(['Budget', 'Food', '350', '1250', '700']);
    expect([cellAt(of, 'One', 'C5')?.f, cellAt(of, 'One', 'B4')?.b, of.info().clashes]).toEqual(['B4*2', true, []]);
    expect(of.undo()).toMatchObject({ ok: true });
    expect([at(of, 'B4', 'C5'), cellAt(of, 'One', 'B4')?.b, of.dirty]).toEqual([['350', '700'], undefined, true]);
    expect(of.undo()).toMatchObject({ ok: true });
    expect([at(of, 'B4', 'C5'), of.dirty]).toEqual([['300', ''], false]);
  });

  it('Ctrl+Z still takes back one edit at a time', () => {
    const of = sheetBook(file([[1], [2], [3], [4]]));
    const now = () => at(of, 'A1', 'A2', 'A3', 'A4');
    of.edit([set('One', { A1: 10 })], null);
    of.edit([set('One', { A2: 20 })], null);
    of.edit([set('One', { A3: 30 })], null);
    bot(of, set('One', { A4: 99 }));
    expect(now()).toEqual(['10', '20', '30', '99']);
    const undone = [1, 2, 3].map(() => [of.undo().ok, now(), of.dirty]);
    expect(undone).toEqual([
      [true, ['10', '20', '3', '99'], true],
      [true, ['10', '2', '3', '99'], true],
      [true, ['1', '2', '3', '99'], false],
    ]);
    expect(of.undo().ok).toBe(false);
    for (let i = 0; i < 3; i++) of.undo({ redo: true });
    expect(now()).toEqual(['10', '20', '30', '99']);
  });

  it('takes back one edit at a time also when there are more than the history keeps', () => {
    const of = sheetBook(file([[0], ['theirs']]));
    for (let i = 1; i <= 230; i++) of.edit([set('One', { A1: i })], null);
    bot(of, set('One', { A2: 'bot' }));
    of.undo();
    expect(at(of, 'A1', 'A2')).toEqual(['229', 'bot']);
    of.undo();
    expect(at(of, 'A1', 'A2')).toEqual(['228', 'bot']);
  });

  it('asks about the cell where it is after rows the person put in', () => {
    const of = sheetBook(file(start));
    of.edit([set('One', { B1: 950 })], null);
    of.edit([lines('insert', 1)], null);
    bot(of, set('One', { B1: 999 }));
    expect(of.info().clashes).toEqual([{ sheet: 'One', at: 'B2', mine: '950', theirs: '999' }]);
    expect(of.undo().ok).toBe(true);
    expect(of.info().clashes).toEqual([{ sheet: 'One', at: 'B1', mine: '950', theirs: '999' }]);
    expect(of.undo().ok).toBe(true);
    expect([of.info().clashes, at(of, 'B1'), of.dirty]).toEqual([[], ['999'], false]);
  });

  it('asks about the cell under the new name of its sheet', () => {
    const of = sheetBook(file(start));
    of.edit([set('One', { B1: 950 })], null);
    of.edit([{ op: 'renameSheet', sheet: 'One', name: 'Uno' }], null);
    of.edit([set('Uno', { B1: 960, B2: 310 })], null);
    bot(of, set('One', { B1: 999 }));
    expect([of.info().clashes, shownAt(of, 'Uno', 'B2')]).toEqual([[{ sheet: 'Uno', at: 'B1', mine: '960', theirs: '999' }], '310']);
    of.undo();
    of.undo();
    expect([of.info().clashes, shownAt(of, 'One', 'B2')]).toEqual([[{ sheet: 'One', at: 'B1', mine: '950', theirs: '999' }], '300']);
  });

  it('keeps a filled error an error', () => {
    const of = sheetBook(hand(rows('<row r="1"><c r="A1" t="e"><v>#N/A</v></c><c r="B1" t="b"><f>ISNA(A2)</f><v>0</v></c><c r="C1"><v>1</v></c></row>')));
    of.edit([{ op: 'fill', sheet: 'One', from: 'A1:A1', to: 'A1:A2' }], null);
    bot(of, set('One', { C1: 2 }));
    expect([cellAt(of, 'One', 'A2')?.k, shownAt(of, 'One', 'B1'), shownAt(of, 'One', 'C1')]).toEqual(['e', 'TRUE', '2']);
  });

  it('keeps the last thing typed in a cell the bot changed too, and undoes to the one before', () => {
    const of = sheetBook(file(start));
    of.edit([set('One', { B1: 950 })], null);
    of.edit([set('One', { B1: 960 })], null);
    bot(of, set('One', { B1: 999 }));
    const mine = () => of.info().clashes.map((c) => c.mine);
    expect(mine()).toEqual(['960']);
    of.undo();
    expect(mine()).toEqual(['950']);
    of.undo();
    expect([mine(), of.dirty]).toEqual([[], false]);
  });

  it('refuses the bot when the row it deletes holds an unsaved edit, and changes nothing', () => {
    const of = sheetBook(file(start));
    of.edit([set('One', { B2: 350 })], null);
    const { rev } = of;
    expect(of.prepare([lines('delete', 2)], BOT, BATCH)).toMatchObject({ ok: false, problem: 'changed', detail: expect.stringContaining('B2') as string });
    expect(() => of.commit()).toThrow();
    expect([of.rev, at(of, 'B2', 'B3'), of.info().dirty]).toEqual([rev, ['350', '1250'], true]);
  });

  it('puts the unsaved row and column changes of the person over cells the bot changed', () => {
    const of = sheetBook(file(start));
    of.edit([lines('insert', 1)], null);
    of.edit([set('One', { A1: 'Costs' })], null);
    bot(of, set('One', { B2: 310 }));
    expect(at(of, 'A1', 'B2', 'B3', 'B4')).toEqual(['Costs', '900', '310', '1210']);
  });

  it('lets no two hands move rows of one sheet at once, but of two sheets', () => {
    const of = sheetBook(file(start));
    of.edit([lines('insert', 1)], null);
    expect(of.prepare([lines('insert', 3)], BOT, BATCH)).toMatchObject({ ok: false, problem: 'changed' });
    expect(of.prepare([{ op: 'sort', sheet: 'One', col: 2, dir: 'asc', header: false }], BOT, BATCH)).toMatchObject({ ok: false, problem: 'changed' });
    bot(of, { op: 'insert', sheet: 'Two', axis: 'row', at: 1, count: 1 });
    expect([shownAt(of, 'Two', 'A2'), at(of, 'A2')]).toEqual(['two', ['Rent']]);
  });

  it("undoes the bot's change under what the person typed", () => {
    const of = sheetBook(file(start));
    of.edit([set('One', { B2: 350 })], null);
    bot(of, lines('insert', 1, 1));
    expect(of.undo({ batch: BATCH })).toMatchObject({ ok: true });
    expect([at(of, 'A1', 'B2', 'B3'), of.dirty]).toEqual([['Rent', '350', '1250'], true]);
  });

  it('forgets what it prepared when another edit comes first', () => {
    const of = sheetBook(file(start));
    expect(of.prepare([set('One', { B1: 1 })], BOT, BATCH)).toMatchObject({ ok: true });
    of.edit([set('One', { B2: 2 })], null);
    expect(() => of.commit()).toThrow();
    expect(at(of, 'B1', 'B2')).toEqual(['900', '2']);
  });

  it('loses nothing that was typed, whatever the bot does', () => {
    const next = seeded(11);
    for (let round = 0; round < 60; round++) {
      const of = sheetBook(file(Array.from({ length: 10 }, (_, r) => [`r${String(r)}`, r, { f: `B${String(r + 1)}+1` }])));
      const typed: string[] = [];
      for (let i = 0; i < 4; i++) {
        const text = `mine ${String(round)}.${String(i)}`;
        const place = `${'ABC'[next(3)] ?? 'A'}${String(1 + next(10))}`;
        if (typed.some((t) => t.startsWith(`${place}=`))) continue;
        typed.push(`${place}=${text}`);
        of.edit([set('One', { [place]: text })], null);
      }
      const ops: SheetOp[] = Array.from({ length: 1 + next(3) }, () => (next(3) === 0 ? lines('insert', 1 + next(10), 1 + next(3), next(2) === 0 ? 'row' : 'col') : next(4) === 0 ? lines('delete', 1 + next(10)) : set('One', { [`${'ABC'[next(3)] ?? 'A'}${String(1 + next(10))}`]: 'bot' })));
      if (of.prepare(ops, BOT, BATCH).ok) of.commit();
      const words = [of.text(1e6), ...of.info().clashes.map((c) => c.mine)].join('\n');
      for (const t of typed) expect(words).toContain(t.slice(t.indexOf('=') + 1));
    }
  });
});

describe('another program changes the file', () => {
  const start: Data = [['Rent', 900], ['Food', 300]];
  const changed = (data: Data, ...ops: SheetOp[]): Uint8Array => ops.reduce((book, op) => apply(book, op), open(file(data))).toBytes();

  it('shows the new file when nothing is unsaved', () => {
    const of = sheetBook(file(start));
    of.edit([set('One', { B1: 1 })], null);
    of.saved();
    const base = of.rev;
    expect(of.overlay(changed(start, lines('insert', 1), set('One', { A1: 'New' })))).toMatchObject({ ok: true });
    expect([at(of, 'A1', 'B2'), of.dirty]).toEqual([['New', '900'], false]);
    expect(of.edit([set('One', { B1: 2 })], null, { base })).toMatchObject({ ok: false, problem: 'changed' });
  });

  it('lays unsaved cells over it, and asks about the ones both changed', () => {
    const of = sheetBook(file(start));
    of.edit([set('One', { B1: 950, B2: 310 })], null);
    expect(of.overlay(changed(start, set('One', { B2: 333, C1: { f: 'B1*2' } })))).toMatchObject({ ok: true });
    expect([at(of, 'B1', 'B2', 'C1'), of.dirty]).toEqual([['950', '333', '1900'], true]);
    expect(of.info().clashes).toEqual([{ sheet: 'One', at: 'B2', mine: '310', theirs: '333' }]);
  });

  it('Ctrl+Z still takes back one edit at a time, and a bot keeps its own', () => {
    const of = sheetBook(file([[1], [2], [3], [4]]));
    const now = () => at(of, 'A1', 'A2', 'A3', 'A4');
    of.edit([set('One', { A1: 10 })], null);
    of.edit([set('One', { A2: 20 })], BOT, { batch: BATCH });
    of.edit([set('One', { A3: 30 })], null);
    expect(of.overlay(changed([[1], [2], [3], [4]], set('One', { A4: 44 })))).toMatchObject({ ok: true });
    expect([now(), cellAt(of, 'One', 'A2')?.m]).toEqual([['10', '20', '30', '44'], 'bot']);
    of.undo();
    expect([now(), of.dirty]).toEqual([['10', '20', '3', '44'], true]);
    of.undo();
    expect(now()).toEqual(['1', '20', '3', '44']);
    expect(of.undo().ok).toBe(false);
    expect(of.undo({ batch: BATCH }).ok).toBe(true);
    expect([now(), of.dirty]).toEqual([['1', '2', '3', '44'], false]);
  });

  it('does not guess when rows moved here, or a sheet is gone there', () => {
    const of = sheetBook(file(start));
    of.edit([lines('insert', 1)], null);
    expect(of.overlay(changed(start, set('One', { B1: 1 })))).toMatchObject({ ok: false, problem: 'changed' });
    expect(at(of, 'A2')).toEqual(['Rent']);
    of.discard();
    of.edit([{ op: 'set', sheet: 'Two', cells: [{ at: 'A1', v: 'mine' }] }], null);
    expect(of.overlay(changed(start, { op: 'deleteSheet', sheet: 'Two' }))).toMatchObject({ ok: false, problem: 'changed' });
    expect(shownAt(of, 'Two', 'A1')).toBe('mine');
  });

  it('keeps the open book when the new file cannot be read', () => {
    const of = sheetBook(file(start));
    expect(of.overlay(Buffer.from('half a file'))).toMatchObject({ ok: false, problem: 'unreadable' });
    expect(at(of, 'B1')).toEqual(['900']);
  });
});
