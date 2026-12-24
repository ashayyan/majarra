import { describe, expect, it } from 'vitest';
import { newWorkbook, type SheetBook } from '../../src/index.js';
import { bytesOf, partsOf, set, sheetBook, shownAt } from './helpers.js';

const start = () =>
  sheetBook(newWorkbook([{ name: 'One', rows: [['Kind', 'Cost', 'Twice'], ['rent', 900, { f: 'B2*2' }], ['Food', 12.5, { f: 'B3*2' }], ['food', 300, { f: 'B4*2' }], [null, 40, { f: 'B5*2' }], ['Item 10', 1], ['Item 9', 1]] }]));
const seen = (of: SheetBook, view: string | null): number[] => of.rows({ sheet: 'One', view, from: 1, count: 200, col: 1, cols: 3 })?.rows.map((r) => r.n) ?? [];

describe('a filtered view', () => {
  it.each([
    [[{ col: 1, text: 'FOO' }], [1, 3, 4]],
    [[{ col: 1, values: ['rent', ''] }], [1, 2, 5]],
    [[{ col: 2, min: 40 }], [1, 2, 4, 5]],
    [[{ col: 2, min: 1, max: 40 }], [1, 3, 5, 6, 7]],
    [[{ col: 3, min: 100 }, { col: 1, text: 'food' }], [1, 4]],
    [[{ col: 1, text: 'nothing' }], [1]],
  ])('shows for %j the rows %j', (filters, expected) => {
    const of = start();
    const made = of.view('One', filters);
    expect([made?.total, seen(of, made?.view ?? null)]).toEqual([expected.length, expected]);
  });

  it('changes nothing in the file, and gives the whole sheet back', () => {
    const of = start();
    const before = partsOf(of.bytes());
    of.view('One', [{ col: 1, text: 'rent' }]);
    expect(of.dirty).toBe(false);
    expect(partsOf(of.bytes())).toEqual(before);
    expect(of.view('One', [])).toEqual({ view: null, total: 7 });
    expect(of.view('None', [])).toBeNull();
  });

  it('keeps an edited row in sight, and follows rows and columns that move', () => {
    const of = start();
    const view = of.view('One', [{ col: 1, text: 'food' }])?.view ?? null;
    of.edit([set('One', { A3: 'changed' })], null);
    expect(seen(of, view)).toEqual([1, 3, 4]);
    of.edit([{ op: 'insert', sheet: 'One', axis: 'col', at: 1, count: 1 }, { op: 'insert', sheet: 'One', axis: 'row', at: 2, count: 2 }], null);
    expect(seen(of, view)).toEqual([1, 6]);
    of.edit([{ op: 'renameSheet', sheet: 'One', name: 'First' }], null);
    expect(of.rows({ sheet: 'First', view, from: 1, count: 9, col: 1, cols: 1 })?.total).toBe(2);
  });

  it('keeps the frozen rows of a file in sight', () => {
    const of = sheetBook(bytesOf('openpyxl.xlsx'));
    const tab = of.info().tabs.find((t) => t.frozenRows > 0);
    expect(tab).toBeDefined();
    const made = of.view(tab?.name ?? '', [{ col: 1, text: 'no such words' }]);
    expect(made?.total).toBe(tab?.frozenRows);
  });

  it('lists the words of a column with how often they show', () => {
    const of = start();
    expect(of.values('One', 1)).toEqual({ values: [{ t: '', count: 1 }, { t: 'Food', count: 1 }, { t: 'food', count: 1 }, { t: 'Item 9', count: 1 }, { t: 'Item 10', count: 1 }, { t: 'rent', count: 1 }].sort((a, b) => new Intl.Collator('en', { numeric: true, sensitivity: 'base' }).compare(a.t, b.t)), more: false });
    expect(of.values('One', 1, 'item')?.values.map((v) => v.t)).toEqual(['Item 9', 'Item 10']);
    expect(of.values('One', 3)?.values.map((v) => v.t)).toEqual(['', '25', '80', '600', '1800']);
    expect(of.values('None', 1)).toBeNull();
  });

  it('says when there are more words than it lists', () => {
    const of = sheetBook(newWorkbook([{ name: 'One', rows: [['n'], ...Array.from({ length: 600 }, (_, i) => [i])] }]));
    const { values, more } = of.values('One', 1) ?? { values: [], more: false };
    expect([values.length, more]).toEqual([500, true]);
    expect(shownAt(of, 'One', 'A601')).toBe('599');
  });
});
