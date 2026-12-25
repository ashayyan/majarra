/** A sort works on one list: the rows and columns around the chosen cell, as Excel finds them. */
import { describe, expect, it } from 'vitest';
import type { SheetOp } from '@majarra/shared';
import { applyOp, type Workbook } from '../../src/index.js';
import { apply, cell, hand, made, NS, open, rows, sheetBook, shownAt } from './helpers.js';

type Sort = Extract<SheetOp, { op: 'sort' }>;
type Line = readonly (string | number | null)[];
const sort = (more: Partial<Sort> = {}): Sort => ({ op: 'sort', sheet: 'One', col: 2, dir: 'asc', ...more });
/** The sheet as lines of text: a formula with its equals sign, '' for nothing. */
const lines = (book: Workbook, count: number, cols = 2): string[][] =>
  Array.from({ length: count }, (_, r) =>
    Array.from({ length: cols }, (_, c) => {
      const found = cell(book, 'One', `${String.fromCharCode(65 + c)}${String(r + 1)}`);
      return found?.f != null ? `=${found.f}` : String(found?.v ?? '');
    }),
  );
/** Column A after the sort, read from the file it is saved as. */
const order = (book: Workbook, op: Sort, count: number): string => lines(open(apply(book, op).toBytes()), count).map(([a]) => a ?? '').join(' ');
const refused = (book: Workbook, op: Sort): string => {
  const done = applyOp(book, op);
  return done.ok ? 'done' : (done.lock ?? done.detail ?? '');
};
const told = (book: Workbook, op: Sort) => {
  const done = applyOp(book, op);
  return done.ok ? done.sorted : 'refused';
};

const COSTS: readonly Line[] = [['Item', 'Price'], ['Oak', 30], ['Ash', 10], ['Elm', 20]];
const INCOME: readonly Line[] = [['Income', 'Amount'], ['Salary', 5], ['Rent', 7], ['Gifts', 6]];
const TWO = [...COSTS, [null], ...INCOME];
const COSTS_KEPT = 'Item Oak Ash Elm';
const INCOME_KEPT = 'Income Salary Rent Gifts';

describe('two lists on one sheet', () => {
  it.each([
    ['the first', { row: 3 }, `Item Ash Elm Oak  ${INCOME_KEPT}`, 'A2:B4'],
    ['the first, by its headings', { row: 1 }, `Item Ash Elm Oak  ${INCOME_KEPT}`, 'A2:B4'],
    ['the second', { row: 8 }, `${COSTS_KEPT}  Income Salary Gifts Rent`, 'A7:B9'],
    ['the second, by its headings', { row: 6, dir: 'desc' }, `${COSTS_KEPT}  Income Rent Gifts Salary`, 'A7:B9'],
  ] as const)('only %s is sorted, and it says which rows', (_, where, after, range) => {
    expect(order(made(TWO), sort(where), 9)).toBe(after);
    expect(told(made(TWO), sort(where))).toEqual({ range, beside: false });
  });

  it('neither is, when only the column is named', () => {
    expect(refused(made(TWO), sort())).toBe('Column B runs through more than one list: A1:B4 and A6:B9. Choose a cell in the one to sort.');
    expect(refused(made(TWO), sort({ header: true }))).toMatch(/more than one list/);
    expect(refused(made([...TWO, [null], ['Pets', 'Age'], ['Rex', 4], ['Tom', 2], [null], ['Cars', 'Age'], ['Red', 4], ['Blue', 2]]), sort())).toBe(
      'Column B runs through more than one list: A1:B4, A6:B9, A11:B13 and one more. Choose a cell in the one to sort.',
    );
    // A total under a list is a part of it, and a whole list under that is not.
    expect(refused(made([...COSTS, [null], ['Total', '=SUM(B2:B4)'], [null], ['Name', 'City'], ['Bob', 'Rome'], ['Ann', 'Oslo']]), sort({ col: 1 }))).toMatch(/more than one list: A1:B4 and A8:B10/);
  });

  it('the column alone will do when only one list has it', () => {
    const wider = made([...COSTS, [null], ['Income', 'Amount', 'Tax'], ['Salary', 5, 3], ['Rent', 7, 1]]);
    expect(order(wider, sort({ col: 3 }), 8)).toBe(`${COSTS_KEPT}  Income Rent Salary`);
    expect(told(wider, sort({ col: 3 }))).toEqual({ range: 'A7:C8', beside: false });
  });

  it('an empty cell between them is in neither, and one right under a list is at that list', () => {
    expect(refused(made(TWO), sort({ row: 5 }))).toBe('B5 is next to more than one list: A1:B4 and A6:B9. Choose a cell in the one to sort.');
    expect(order(made(TWO), sort({ row: 10 }), 9)).toBe(`${COSTS_KEPT}  Income Salary Gifts Rent`);
    expect(refused(made(TWO), sort({ row: 20 }))).toBe('There is no list around B20. Choose a cell inside the list to sort.');
    expect(refused(made(TWO), sort({ row: 3, col: 6 }))).toBe('There is no list around F3. Choose a cell inside the list to sort.');
  });

  it('an empty cell inside a list stands for that list', () => {
    const gaps = made([['Item', 'Price', 'Note', 'Shop'], ['Oak', 30, 'dry', 'North'], ['Ash', 10], ['Elm', 20, 'wet', 'South']]);
    expect(order(gaps, sort({ row: 3, col: 4 }), 4)).toBe('Item Oak Elm Ash');
  });
});

describe('an empty row inside a list', () => {
  const split = () => made([...COSTS, [null], ['Fir', 5], ['Yew', 1]]);
  it('ends it: the rows on the other side stay, and it says which rows were sorted', () => {
    expect(order(split(), sort({ row: 2 }), 7)).toBe('Item Ash Elm Oak  Fir Yew');
    expect(told(split(), sort({ row: 2 }))).toEqual({ range: 'A2:B4', beside: false });
    expect(order(split(), sort({ row: 6 }), 7)).toBe('Item Oak Ash Elm  Yew Fir');
  });
  it('makes two lists of it for who names only the column', () => {
    expect(refused(split(), sort())).toMatch(/more than one list: A1:B4 and A6:B7/);
  });
});

describe('what stands over a list', () => {
  const [, ...DATA] = COSTS;
  it.each([
    ['a title and an empty row', [['Budget'], [null], ...COSTS], 5, 'Budget  Item Ash Elm Oak'],
    ['a title right over the headings', [['Budget'], ...COSTS], 3, 'Budget Item Ash Elm Oak'],
    ['a title and a date right over them', [['Budget'], [46_000], ...COSTS], 5, 'Budget 46000 Item Ash Elm Oak'],
    ['headings of which one has no words', [['Item', 'Price', null], ['Oak', 30, 'dry'], ['Ash', 10, 'wet'], ['Elm', 20, 'dry']], 3, 'Item Ash Elm Oak'],
    ['a title over a list of words', [['People'], ['Name', 'City'], ['Bob', 'Rome'], ['Ann', 'Oslo'], ['Cat', 'Bonn']], 4, 'People Name Cat Ann Bob'],
    ['a title over rows with no headings', [['Trees'], ...DATA], 3, 'Trees Ash Elm Oak'],
    ['nothing: rows with no headings are all sorted', DATA, 2, 'Ash Elm Oak'],
  ] as const)('%s', (_, table: readonly Line[], row, after) => {
    expect(order(made(table), sort({ row }), table.length)).toBe(after);
  });

  it('headings right under a title stay even when they are only called the first row', () => {
    expect(order(made([['Budget'], ...COSTS]), sort({ header: true }), 5)).toBe('Budget Item Ash Elm Oak');
  });

  it('headings that Excel made dates of stay: "Jan 2024" is the first of January', () => {
    const styles = `<styleSheet ${NS}><fonts count="1"><font/></fonts><fills count="1"><fill/></fills><borders count="1"><border/></borders><cellXfs count="2"><xf fontId="0"/><xf numFmtId="17" fontId="0" applyNumberFormat="1"/></cellXfs></styleSheet>`;
    const line = (n: number, name: string, at: number[], date: boolean) =>
      `<row r="${String(n)}"><c r="A${String(n)}" t="inlineStr"><is><t>${name}</t></is></c>${at.map((v, i) => `<c r="${'BC'[i] ?? ''}${String(n)}"${date ? ' s="1"' : ''}><v>${String(v)}</v></c>`).join('')}</row>`;
    const book = (...data: string[]) =>
      open(
        hand(rows(line(1, 'Item', [45_292, 45_323], true) + data.join('')), {
          parts: { 'xl/styles.xml': styles },
          rels: '<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>',
        }),
      );
    expect(order(book(line(2, 'Oak', [50_000, 1], false), line(3, 'Ash', [10, 2], false)), sort({ row: 2 }), 3)).toBe('Item Ash Oak');
    // Dates over dates are rows of a list.
    expect(order(book(line(2, 'Ash', [45_000, 45_001], true), line(3, 'Elm', [45_100, 45_101], true)), sort({ row: 2 }), 3)).toBe('Ash Elm Item');
  });

  it('bold headings that are years stay', () => {
    const styles = `<styleSheet ${NS}><fonts count="2"><font/><font><b/></font></fonts><fills count="1"><fill/></fills><borders count="1"><border/></borders><cellXfs count="2"><xf fontId="0"/><xf fontId="1" applyFont="1"/></cellXfs></styleSheet>`;
    const line = (n: number, at: number[], bold: boolean) => `<row r="${String(n)}">${at.map((v, i) => `<c r="${'AB'[i] ?? ''}${String(n)}"${bold ? ' s="1"' : ''}><v>${String(v)}</v></c>`).join('')}</row>`;
    const years = open(
      hand(rows(line(1, [2025, 2026], true) + line(2, [3, 30], false) + line(3, [1, 10], false)), {
        parts: { 'xl/styles.xml': styles },
        rels: '<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>',
      }),
    );
    expect(lines(apply(years, sort({ row: 2 })), 3)).toEqual([['2025', '2026'], ['1', '10'], ['3', '30']]);
  });

  it.each([
    ['years', [['Product', 2023, 2024], ['Oak', 3000, 1], ['Ash', 100, 2], ['Elm', 2500, 3]]],
    ['months and a year', [['Name', 'Jan', 'Feb', 2024], ['Oak', 3000, 1, 5], ['Ash', 100, 2, 6], ['Elm', 2500, 3, 7]]],
    ['years over an empty corner', [[null, 2023, 2024], ['Oak', 3000, 1], ['Ash', 100, 2], ['Elm', 2500, 3]]],
    ['years from the last back', [['Product', 2024, 2023, 2022], ['Oak', 3000, 1, 5], ['Ash', 100, 2, 6], ['Elm', 2500, 3, 7]]],
    ['years with a word after them', [['Product', 2023, 2024, 'Change'], ['Oak', 3000, 1, '=C2-B2'], ['Ash', 100, 2, '=C3-B3'], ['Elm', 2500, 3, '=C4-B4']]],
  ] as const)('headings that are %s stay without bold, and nothing has to be said', (_, table: readonly Line[]) => {
    const [head = []] = table;
    const after = [String(head[0] ?? ''), 'Ash', 'Elm', 'Oak'].join(' ');
    expect(order(made(table), sort({ row: 3 }), 4)).toBe(after);
    expect(order(made(table), sort(), 4)).toBe(after);
    expect(told(made(table), sort({ row: 3 }))).toBeUndefined();
    expect(order(made([['Sales'], ...table]), sort({ row: 4 }), 5)).toBe(`Sales ${after}`);
  });

  it('one year alone over other numbers is taken for a heading, and that is said', () => {
    const table = [['Product', 2024], ['Oak', 3000], ['Ash', 100], ['Elm', 2500]];
    expect(order(made(table), sort({ row: 3 }), 4)).toBe('Product Ash Elm Oak');
    expect(told(made(table), sort({ row: 3 }))).toEqual({ range: 'A2:B4', beside: false, first: 'headings' });
    // Who says what the first row is needs no answer.
    expect(told(made(table), sort({ row: 3, header: true }))).toBeUndefined();
    expect(told(made(table), sort({ row: 3, firstRow: 'data' }))).toBeUndefined();
    expect(order(made(table), sort({ row: 3, firstRow: 'data' }), 4)).toBe('Ash Product Elm Oak');
  });

  it.each([
    ['two amounts', [1950, 2010]],
    ['two round amounts', [2000, 2100]],
    ['three amounts in even steps', [1900, 2000, 2100]],
    ['the same amount twice', [2000, 2000]],
    ['two amounts a decade apart', [2010, 2000]],
  ] as const)('a first row that only looks like years stays on top, and that is said: %s', (_, first) => {
    const table: readonly Line[] = [['Rent', ...first], ['Food', 650, 700, 1], ['Car', 300, 310, 2], ['Phone', 99, 120, 3]].map((line) => line.slice(0, first.length + 1));
    expect(order(made(table), sort({ row: 2, col: 2 }), 4)).toBe('Rent Phone Car Food');
    expect(told(made(table), sort({ row: 2, col: 2 }))).toMatchObject({ first: 'headings' });
    // The other way with one press.
    expect(order(made(table), sort({ row: 2, col: 2, firstRow: 'data' }), 4)).toBe('Phone Car Food Rent');
  });

  it('a first row with a year over other years is sorted with them, and that is said', () => {
    const table = [['Oak', 2023, 2024], ['Ash', 1999, 2001], ['Elm', 2010, 2012]];
    expect(order(made(table), sort({ row: 2 }), 3)).toBe('Ash Elm Oak');
    expect(told(made(table), sort({ row: 2 }))).toEqual({ range: 'A1:C3', beside: false, first: 'data' });
  });

  it('a total under years does not make headings of the first year', () => {
    const planted = [['Oak', 2023], ['Ash', 1999], ['Total', '=SUM(B1:B2)']];
    expect(order(made(planted), sort({ row: 1 }), 3)).toBe('Ash Oak Total');
    expect(told(made(planted), sort({ row: 1 }))).toMatchObject({ first: 'data' });
    expect(order(made([['Oak', 2023], ['Ash', 1999], ['Elm', 2010], ['Total', 6032]]), sort({ row: 1 }), 4)).toBe('Ash Elm Oak Total');
  });

  it('a first row of plain numbers is a row like the others', () => {
    for (const first of [['Oak', 30.5, 2024], ['Oak', 2023, 12], ['Oak', 2023.5, 2024]])
      expect(told(made([first, ['Ash', 10, 5], ['Elm', 20, 6]]), sort({ row: 2 }))).toBeUndefined();
  });

  it('who says that the first row is no heading, or is one, is right', () => {
    const words = made([['Name', 'City'], ['Bob', 'Rome'], ['Ann', 'Oslo']]);
    expect(order(words, sort({ row: 2 }), 3)).toBe('Name Ann Bob');
    expect(order(words, sort({ row: 2, col: 1, header: false }), 3)).toBe('Ann Bob Name');
    expect(order(words, sort({ row: 2, col: 1, firstRow: 'data' }), 3)).toBe('Ann Bob Name');
    expect(order(made([['Oak', 30], ['Ash', 10], ['Elm', 20]]), sort({ row: 2, firstRow: 'headings', dir: 'desc' }), 3)).toBe('Oak Elm Ash');
  });

  it('what is said of the first row of the sheet does not count for a list further down', () => {
    expect(order(made(TWO), sort({ row: 8, firstRow: 'data' }), 9)).toBe(`${COSTS_KEPT}  Income Salary Gifts Rent`);
    expect(order(made([...COSTS, [null], ['Fir', 5], ['Yew', 1]]), sort({ row: 6, firstRow: 'headings' }), 7)).toBe('Item Oak Ash Elm  Yew Fir');
  });

  it('merged cells in a title or in another list are no hindrance, and those among the rows are', () => {
    const merged = (at: string) => made([['Budget'], ...COSTS, [null], ...INCOME], {}, `<mergeCells count="1"><mergeCell ref="${at}"/></mergeCells>`);
    expect(order(merged('A1:B1'), sort({ row: 3 }), 5)).toBe('Budget Item Ash Elm Oak');
    expect(order(merged('A8:B8'), sort({ row: 3 }), 5)).toBe('Budget Item Ash Elm Oak');
    expect(refused(merged('A3:A4'), sort({ row: 3 }))).toBe('Rows with merged cells cannot be sorted.');
  });
});

describe('what stands under a list', () => {
  it.each([
    ['a note after an empty row', [...COSTS, [null], ['A note: prices include tax']], ' A note: prices include tax'],
    ['a note right under it', [...COSTS, ['A note: prices include tax']], 'A note: prices include tax'],
    ['a short note right under it', [...COSTS, ['* with tax']], '* with tax'],
    ['a total right under it', [...COSTS, ['Total', '=SUM(B2:B4)']], 'Total'],
    ['a total that was typed', [...COSTS, ['Total', 60]], 'Total'],
    ['a total and a note', [...COSTS, ['Total', '=SUM(B2:B4)'], ['Source: the shop']], 'Total Source: the shop'],
    ['a note and a total', [...COSTS, ['Note: with tax'], ['Grand total:', 60]], 'Note: with tax Grand total:'],
    ['a total after an empty row', [...COSTS, [null], ['Total', '=SUM(B2:B4)']], ' Total'],
  ] as const)('%s stays', (_, table: readonly Line[], under) => {
    for (const dir of ['asc', 'desc'] as const) for (const col of [1, 2]) {
      const after = order(made(table), sort({ row: 2, dir, col }), table.length);
      expect(after).toBe(`${dir === 'asc' ? 'Item Ash Elm Oak' : 'Item Oak Elm Ash'} ${under}`);
    }
    expect(told(made(table), sort({ row: 2 }))).toEqual({ range: 'A2:B4', beside: false });
  });

  it('a note over merged cells stays', () => {
    const noted = made([...COSTS, ['Tax included']], {}, '<mergeCells count="1"><mergeCell ref="A5:B5"/></mergeCells>');
    expect(order(noted, sort({ row: 2 }), 5)).toBe('Item Ash Elm Oak Tax included');
  });

  it('a last row of which only the price is missing is sorted with the others', () => {
    expect(order(made([...COSTS, ['Birch']]), sort({ row: 2, col: 1 }), 5)).toBe('Item Ash Birch Elm Oak');
  });

  it('totals and notes are no lists of their own for who names only the column', () => {
    const table = [...COSTS, [null], ['Total', '=SUM(B2:B4)'], ['Tax', '=B6*0.2'], [null], ['Prices of May']];
    expect(order(made(table), sort({ col: 1 }), 4)).toBe('Item Ash Elm Oak');
  });
});

describe('two lists side by side, an empty column between them', () => {
  const beside = (more: Line = []) => made([['Item', 'Price', null, 'Income', 'Amount'], ['Oak', 30, null, 'Salary', 5], ['Ash', 10, null, 'Rent', 7], ['Elm', 20, null, 'Gifts', '=B2'], [null, null, null, 'Lost', 1], ...(more.length > 0 ? [more] : [])]);
  it('only the cells of the chosen one move, and it says so', () => {
    const book = beside();
    const left = open(apply(book, sort({ row: 2 })).toBytes());
    expect(lines(left, 5, 5)).toEqual([['Item', 'Price', '', 'Income', 'Amount'], ['Ash', '10', '', 'Salary', '5'], ['Elm', '20', '', 'Rent', '7'], ['Oak', '30', '', 'Gifts', '=B4'], ['', '', '', 'Lost', '1']]);
    expect(told(book, sort({ row: 2 }))).toEqual({ range: 'A2:B4', beside: true });
    const right = open(apply(book, sort({ row: 2, col: 4 })).toBytes());
    expect(lines(right, 5, 5)).toEqual([['Item', 'Price', '', 'Income', 'Amount'], ['Oak', '30', '', 'Gifts', '=B2'], ['Ash', '10', '', 'Lost', '1'], ['Elm', '20', '', 'Rent', '7'], ['', '', '', 'Salary', '5']]);
    expect(told(book, sort({ row: 2, col: 4 }))).toEqual({ range: 'D2:E5', beside: true });
  });
  it('the column alone tells which one is meant', () => {
    expect(told(beside(), sort({ col: 5 }))).toEqual({ range: 'D2:E5', beside: true });
  });
  it('a formula that reads some of the moved cells together with others that stay is refused', () => {
    expect(refused(beside([null, '=SUM(B2:E2)']), sort({ row: 2 }))).toMatch(/^B6 uses B2:E2, which is only part of the rows to sort\./);
    expect(told(beside([null, null, null, null, null, '=SUM(A1:E5)']), sort({ row: 2 }))).toEqual({ range: 'A2:B4', beside: true });
    expect(told(beside([null, null, null, null, null, '=SUM(D2:E2)']), sort({ row: 2 }))).toEqual({ range: 'A2:B4', beside: true });
  });
  it('works in a CSV', () => {
    const csv = open(Buffer.from('k,n,,x\nb,2,,1\na,1,,9\n'), 'One.csv');
    expect(Buffer.from(apply(csv, sort({ row: 2, sheet: 'One' })).toBytes()).toString()).toBe('k,n,,x\na,1,,1\nb,2,,9\n');
  });
});

describe('formulas and links in and out of the list', () => {
  it('go on reading the cells they read', () => {
    const book = made([['Item', 'Price', 'With tax'], ['Oak', 30, '=B2*B8'], ['Ash', 10, '=B3*B8'], ['Elm', 20, '=B4*B8'], [null], ['Best', '=B3'], ['All', '=SUM(B2:B4)'], ['Tax', 1.2]]);
    const next = open(apply(book, sort({ row: 2 })).toBytes());
    expect(lines(next, 8, 3)).toEqual([['Item', 'Price', 'With tax'], ['Ash', '10', '=B2*B8'], ['Elm', '20', '=B3*B8'], ['Oak', '30', '=B4*B8'], ['', '', ''], ['Best', '=B2', ''], ['All', '=SUM(B2:B4)', ''], ['Tax', '1.2', '']]);
  });
  it('the link of a cell beside the list stays with it', () => {
    const linked = made([['Item', 'Price', null, 'Site'], ['Oak', 30, null, 'x'], ['Ash', 10, null, 'y']], {}, '<hyperlinks><hyperlink ref="A2" location="A1"/><hyperlink ref="D2" location="A1"/></hyperlinks>');
    expect(apply(linked, sort({ row: 2 })).sheet('One')?.frame).toContain('<hyperlink ref="A3" location="A1"/><hyperlink ref="D2" location="A1"/>');
  });
});

describe('a table', () => {
  const table = (ref: string) => ({
    parts: {
      'xl/tables/table1.xml': `<table ${NS} id="1" name="Prices" displayName="Prices" ref="${ref}"><tableColumns count="2"><tableColumn id="1" name="Item"/><tableColumn id="2" name="Price"/></tableColumns></table>`,
      'xl/worksheets/_rels/sheet1.xml.rels': '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/table" Target="../tables/table1.xml"/></Relationships>',
    },
  });
  it('is the list for a cell in it, whatever stands right under it', () => {
    const book = made([...COSTS, ['Birch', 1]], table('A1:B4'));
    expect(order(book, sort({ row: 3 }), 5)).toBe('Item Ash Elm Oak Birch');
    expect(told(book, sort({ row: 3 }))).toEqual({ range: 'A2:B4', beside: false });
  });
});

describe('what is said and what is not', () => {
  it('nothing is, when the list is all there is', () => {
    expect(told(made(COSTS), sort({ row: 2 }))).toBeUndefined();
    expect(told(made(COSTS), sort())).toBeUndefined();
  });
  it('a list of one row has nothing to sort, and that is said', () => {
    expect(refused(made([['Budget'], [null], ...COSTS]), sort({ row: 1, col: 1 }))).toBe('There are fewer than two rows to sort around A1.');
    expect(refused(made(COSTS), sort({ col: 7 }))).toBe('There are fewer than two rows to sort in column G.');
  });
});

describe('undo', () => {
  it.each([
    ['one of two lists', TWO, { row: 8 }],
    ['one of two side by side', [['Item', 'Price', null, 'Two', '=B2'], ['Oak', 30, null, 'x', '=B3'], ['Ash', 10, null, 'y', '=SUM(B2:B3)']], { row: 2 }],
  ] as const)('of a sort of %s brings back every cell, and doing it again sorts it again', (_, table: readonly Line[], where) => {
    const book = sheetBook(made(table).toBytes());
    const all = (now = book) => table.map((_, r) => 'ABCDE'.split('').map((c) => shownAt(now, 'One', `${c}${String(r + 1)}`)));
    book.settle();
    const before = all();
    const bytes = Buffer.from(book.bytes());
    expect(book.edit([sort(where)], null)).toMatchObject({ ok: true, sorted: [{ beside: table !== TWO }] });
    const after = all();
    expect(after).not.toEqual(before);
    expect(book.undo().ok).toBe(true);
    expect(all()).toEqual(before);
    expect(Buffer.from(book.bytes()).equals(bytes)).toBe(true);
    expect(book.undo({ redo: true }).ok).toBe(true);
    expect(all()).toEqual(after);
    expect(all(sheetBook(book.bytes()))).toEqual(after);
  });

  it('a bot hears which rows of the file it sorted, and its change can be taken back', () => {
    const book = sheetBook(made(TWO).toBytes());
    const ready = book.prepare([sort({ row: 8 })], 'bot', 'batch');
    expect(ready).toMatchObject({ ok: true, sorted: [{ range: 'A7:B9', beside: false }] });
    book.commit();
    expect(shownAt(book, 'One', 'A8')).toBe('Gifts');
    expect(shownAt(book, 'One', 'A3')).toBe('Ash');
    expect(book.undo({ batch: 'batch' }).ok).toBe(true);
    expect(shownAt(book, 'One', 'A8')).toBe('Rent');
  });

  it('a draft with a sort in it is made again on the same list', () => {
    const book = sheetBook(made(TWO).toBytes());
    book.edit([sort({ row: 8 })], null);
    const draft = book.draft();
    const again = sheetBook(made(TWO).toBytes());
    expect(draft && again.restore(draft).ok).toBe(true);
    expect(shownAt(again, 'One', 'A8')).toBe('Gifts');
  });
});

it('a list of 50,000 rows with an empty row after each is looked through in time', () => {
  const data = Array.from({ length: 50_000 }, (_, i) => `<row r="${String(i * 2 + 1)}"><c r="A${String(i * 2 + 1)}"><v>${String(i)}</v></c></row>`).join('');
  const book = open(hand(rows(data)));
  const start = performance.now();
  expect(refused(book, sort({ col: 1 }))).toBe('There are fewer than two rows to sort in column A.');
  expect(performance.now() - start).toBeLessThan(5_000);
});
