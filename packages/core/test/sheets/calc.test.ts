import { describe, expect, it } from 'vitest';
import type { SheetOp } from '@majarra/shared';
import { IronCalc } from '../../src/sheets/calc.js';
import { needsArray } from '../../src/sheets/formula-text.js';
import { cellName, newWorkbook, readFormula, type Workbook } from '../../src/index.js';
import { apply, bytesOf, calculator, cellAt, fixture, hand, open, rows, seeded, set, sheetBook, shownAt, WASM } from './helpers.js';

const made = (data: (string | number | boolean | null | { f: string })[][], name = 'One'): Workbook => open(newWorkbook([{ name, rows: data }]));
const values = (calc: IronCalc, book: Workbook): Map<string, unknown> => {
  const out = new Map<string, unknown>();
  for (const sheet of book.sheets) sheet.rows.each((row, r) => row.cells.forEach((c) => c.f !== null && out.set(`${sheet.name}!${cellName(r, c.c)}`, calc.value(sheet.name, r, c.c)?.v)));
  return out;
};

describe('the calculator', () => {
  it('shows for every formula of the Excel test file the value Excel saved', () => {
    const file = fixture('FormulaEvalTestData_Copy.xlsx');
    const book = sheetBook(bytesOf('FormulaEvalTestData_Copy.xlsx'), 'FormulaEvalTestData_Copy.xlsx');
    book.settle();
    let formulas = 0;
    for (const sheet of file.sheets.filter((s) => !s.hidden)) {
      sheet.rows.each((row, r) => {
        for (const cell of row.cells) {
          if (cell.f === null || cell.k === 'z' || /\b(NOW|TODAY|RAND|RANDBETWEEN)\(/i.test(cell.f)) continue;
          formulas++;
          expect(`${sheet.name}!${cellName(r, cell.c)} ${shownAt(book, sheet.name, cellName(r, cell.c))}`).toBe(`${sheet.name}!${cellName(r, cell.c)} ${file.shown(cell)}`);
        }
      });
    }
    expect(formulas).toBeGreaterThan(500);
  });

  it('works out nearly all of that file by itself, but for formulas where Excel takes one cell of a range', () => {
    const file = fixture('FormulaEvalTestData_Copy.xlsx');
    const plain = (f: string | null | undefined) => typeof f === 'string' && !needsArray(readFormula(f, file.nameSet));
    let formulas = 0;
    for (const sheet of file.sheets) sheet.rows.each((row) => (formulas += row.cells.filter((c) => plain(c.f)).length));
    const kept = calculator().check(file).filter((a) => plain(file.cell(a.sheet, a.r1, a.c1)?.f));
    expect(formulas).toBeGreaterThan(1000);
    expect(kept.length / formulas).toBeLessThan(0.07);
  });

  it('says which word of a formula it does not know, and what was likely meant', () => {
    const words = (f: string) => {
      const book = sheetBook(newWorkbook([{ name: 'One', rows: [[1, 2]] }]));
      expect(book.edit([set('One', { C1: { f } })], null).ok).toBe(true);
      return cellAt(book, 'One', 'C1');
    };
    expect(words('SUMM(A1:B1)')).toMatchObject({ t: '#NAME?', x: { word: 'SUMM', kind: 'function', like: 'SUM' } });
    expect(words('SUM(A1:B1)+averge(A1:B1)')?.x).toEqual({ word: 'AVERGE', kind: 'function', like: 'AVERAGE' });
    expect(words('VLOKUP(1,A1:B1,1)')?.x?.like).toBe('VLOOKUP');
    expect(words('QWERTYUI(A1)')?.x).toEqual({ word: 'QWERTYUI', kind: 'function' });
    expect(words('Price*2')?.x).toEqual({ word: 'Price', kind: 'name' });
    expect(words('AGGREGATE(9,6,A1:B1)')).toMatchObject({ x: { word: 'AGGREGATE', kind: 'excel' } });
    for (const f of ['SUM(A1:B1)', 'A1/0', 'NA()']) expect(words(f)?.x).toBeUndefined();
  });

  it('knows an empty text for a result', () => {
    const book = sheetBook(hand(rows('<row r="1"><c r="A1" t="str"><f>IF(B1&gt;1,"x","")</f><v></v></c><c r="B1"><v>1</v></c><c r="C1" t="b"><f>A1=""</f><v>1</v></c><c r="D1" t="str"><f>""</f><v/></c></row>')));
    book.settle();
    expect(cellAt(book, 'One', 'A1')).toEqual({ t: '', k: 's', f: 'IF(B1>1,"x","")' });
    expect([shownAt(book, 'One', 'C1'), shownAt(book, 'One', 'D1')]).toEqual(['TRUE', '']);
    expect(book.info().notes).toEqual([]);
  });

  it('uses the value of the file for a formula only Excel can work out', () => {
    const book = sheetBook(hand(rows('<row r="1"><c r="A1"><f>AGGREGATE(9,6,C1:C2)</f><v>40</v></c><c r="B1"><f>A1+2</f><v>42</v></c><c r="C1"><v>1</v></c></row><row r="2"><c r="C2"><v>5</v></c></row>')));
    book.settle();
    expect([shownAt(book, 'One', 'A1'), shownAt(book, 'One', 'B1')]).toEqual(['40', '42']);
    expect(book.info().notes).toContain('functions_kept');
  });

  it('keeps the value of the file where the calculator gets another one', () => {
    const book = sheetBook(hand(rows('<row r="1"><c r="A1"><f>1+1</f><v>7</v></c><c r="B1"><f>A1*10</f><v>70</v></c></row>')));
    book.settle();
    expect([shownAt(book, 'One', 'A1'), shownAt(book, 'One', 'B1')]).toEqual(['7', '70']);
  });

  it('looks a value up without help from the file', () => {
    const book = sheetBook(hand(rows('<row r="1"><c r="A1"><v>1</v></c><c r="B1"><v>10</v></c><c r="C1"><f>INDEX(B1:B2,MATCH(2,A1:A2,0))</f><v>20</v></c></row><row r="2"><c r="A2"><v>2</v></c><c r="B2"><v>20</v></c></row>')));
    book.settle();
    expect(book.info().notes).toEqual([]);
    book.edit([set('One', { B2: 21 })], null);
    expect(cellAt(book, 'One', 'C1')).toEqual({ t: '21', k: 'n', f: 'INDEX(B1:B2,MATCH(2,A1:A2,0))' });
  });

  it('works out formulas that came without a value', () => {
    const book = sheetBook(hand(rows('<row r="1"><c r="A1"><v>2</v></c><c r="B1"><f>A1*3</f></c></row>')));
    expect(shownAt(book, 'One', 'B1')).toBe('6');
  });

  it('changes a running total over 50,000 rows from its first cell', () => {
    const calc = calculator();
    const book = made(Array.from({ length: 50_000 }, (_, i) => [1, { f: i === 0 ? 'A1' : `B${String(i)}+A${String(i + 1)}` }]));
    calc.use(book);
    expect(calc.value('One', 50_000, 2)?.v).toBe(50_000);
    calc.use(apply(book, set('One', { A1: 11 })));
    expect(calc.value('One', 50_000, 2)?.v).toBe(50_010);
    const last = apply(book, set('One', { A50000: 5 }));
    calc.use(last);
    expect([calc.value('One', 49_999, 2)?.v, calc.value('One', 50_000, 2)?.v]).toEqual([49_999, 50_004]);
  });

  it('says that a formula points at itself, and saves no value for it', () => {
    const book = sheetBook(newWorkbook([{ name: 'One', rows: [[{ f: 'B1' }, { f: 'A1' }]] }]));
    expect(shownAt(book, 'One', 'A1')).toBe('This formula points at itself');
    expect(open(book.bytes()).cell('One', 1, 1)).toMatchObject({ k: 'z', f: 'B1' });
  });

  it.each([
    ['0.1+0.2', 0.30000000000000004],
    ['1/3', 1 / 3],
    ['-2/3*1E-120', (-2 / 3) * 1e-120],
    ['2^70', 2 ** 70],
    ['DATE(2026,1,5)', 46027],
    ['"a"&"b"', 'ab'],
    ['1=1', true],
    ['1/0', '#DIV/0!'],
    ['SUM(A1:A3*2)', 0],
    ['_xlfn.CONCAT("x",1)', 'x1'],
  ])('works out %s', (f, v) => {
    const calc = calculator();
    calc.use(made([[], [], [], [{ f }]]));
    const got = calc.value('One', 4, 1)?.v;
    if (typeof v === 'number') expect(Math.abs(Number(got) - v)).toBeLessThanOrEqual(Math.abs(v) * 1e-14);
    else expect(got).toBe(v);
  });

  it('keeps text that looks like a date, a number or a formula as text', () => {
    const calc = calculator();
    calc.use(made([['1-2', '007', '=1+1', { f: 'A1&"|"&B1&"|"&C1' }]]));
    expect(calc.value('One', 1, 4)?.v).toBe('1-2|007|=1+1');
  });

  it('follows names, other sheets and tables', () => {
    const book = sheetBook(bytesOf('libreoffice.xlsx'));
    book.settle();
    expect(book.info().notes).not.toContain('functions_kept');
    expect(book.edit([set('Plan', { H1: { f: 'TAX2025*100' }, H2: { f: "SUM('Costs 2026'!A1:Z99)" }, H3: { f: 'COUNTA(Kinds[])' } })], null)).toMatchObject({ ok: true });
    for (const at of ['H1', 'H2', 'H3']) expect(Number(shownAt(book, 'Plan', at).replaceAll(',', ''))).toBeGreaterThan(0);
  });

  it('is the same after many edits as one that starts from the end', () => {
    const next = seeded(7);
    const at = () => cellName(1 + next(30), 1 + next(6));
    let book = made(Array.from({ length: 30 }, (_, r) => [r, r * 2, { f: `A${String(r + 1)}+B${String(r + 1)}` }, { f: `SUM(C$1:C${String(r + 1)})` }, `t${String(r)}`, r % 2 === 0]));
    const calc = calculator();
    calc.use(book);
    const op = (): SheetOp => {
      const pick = next(20);
      if (pick === 0) return { op: 'insert', sheet: 'One', axis: 'row', at: 1 + next(30), count: 1 };
      if (pick === 1) return { op: 'delete', sheet: 'One', axis: 'row', at: 1 + next(30), count: 1 };
      if (pick === 2) return { op: 'move', sheet: 'One', axis: 'row', from: 1 + next(10), count: 2, to: 15 + next(10) };
      if (pick === 3) return { op: 'insert', sheet: 'One', axis: 'col', at: 1 + next(6), count: 1 };
      if (pick < 9) return set('One', { [at()]: { f: `${at()}+IF(${at()}>5,${at()},"no")` } });
      if (pick < 12) return set('One', { [at()]: { f: `COUNTIF(${cellName(1, 1)}:${cellName(20, 5)},">3")` } });
      return set('One', { [at()]: pick < 15 ? null : pick < 17 ? 'text' : next(100) / 4 });
    };
    for (let i = 0; i < 200; i++) {
      book = apply(book, op());
      calc.use(book);
    }
    const fresh = calculator();
    fresh.use(book);
    expect(values(calc, book)).toEqual(values(fresh, book));
    expect(values(calc, book).size).toBeGreaterThan(20);
  });

  it('gives the same values after lines moved', () => {
    const start = made(Array.from({ length: 12 }, (_, r) => [r + 1, { f: `A${String(r + 1)}*2` }, { f: 'SUM(A$1:A$12)' }]));
    const calc = calculator();
    calc.use(start);
    const sorted = (book: Workbook) => [...values(calc, book).values()].map(Number).sort((a, b) => a - b);
    const before = sorted(start);
    for (const op of [
      { op: 'insert', sheet: 'One', axis: 'row', at: 4, count: 3 },
      { op: 'insert', sheet: 'One', axis: 'col', at: 1, count: 2 },
      { op: 'move', sheet: 'One', axis: 'row', from: 2, count: 1, to: 6 },
    ] satisfies SheetOp[]) {
      const book = apply(start, op);
      calc.use(book);
      expect(sorted(book)).toEqual(before);
    }
  });

  it('puts no result of a formula into the cells beside it', () => {
    const calc = calculator();
    calc.use(made([[1, { f: 'A1:A3' }], [2, 'stays'], [3]]));
    expect(calc.value('One', 2, 2)).toBeUndefined();
    expect(calc.value('One', 1, 2)?.k).toBe('n');
  });

  it('starts from the bytes of the package', () => {
    expect(WASM.byteLength).toBeGreaterThan(1_000_000);
    expect(new IronCalc(WASM).value('One', 1, 1)).toBeUndefined();
  });
});
