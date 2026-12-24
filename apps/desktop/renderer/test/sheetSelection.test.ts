import { describe, expect, it } from 'vitest';
import type { SheetCell } from '../src/sheets/api';
import { areaName, cellName, colName, colNumber, readArea } from '../src/sheets/cells';
import { copied, fromTsv, movedFormula, putOps, shiftFormula, toTsv } from '../src/sheets/clipboard';
import { areaOf, edge, fillArea, landing, usedArea } from '../src/sheets/selection';
import { editText, readTyped } from '../src/sheets/typed';

const at = (row: number, col: number) => ({ row, col });

describe('cells by name', () => {
  it('counts columns as Excel does', () => {
    expect([1, 26, 27, 702, 703, 16_384].map(colName)).toEqual(['A', 'Z', 'AA', 'ZZ', 'AAA', 'XFD']);
    expect(['a', 'AA', 'XFD'].map(colNumber)).toEqual([1, 27, 16_384]);
    expect(cellName(at(12, 28))).toBe('AB12');
    expect(areaName({ top: 2, left: 2, bottom: 5, right: 3 })).toBe('B2:C5');
  });

  it('reads a cell, a range, whole columns and whole rows, and nothing else', () => {
    expect(readArea(' $b$2 ')).toEqual({ top: 2, left: 2, bottom: 2, right: 2 });
    expect(readArea('c5:B2')).toEqual({ top: 2, left: 2, bottom: 5, right: 3 });
    expect(readArea('B:C')).toEqual({ top: 1, left: 2, bottom: 1_048_576, right: 3 });
    expect(readArea('2:5')).toEqual({ top: 2, left: 1, bottom: 5, right: 16_384 });
    for (const no of ['', 'B', '7', 'B2:C', 'hello', 'ZZZ1', 'A0', 'A1:B2:C3']) expect(readArea(no), no).toBeNull();
  });
});

describe('what is chosen', () => {
  const reach = { rows: 100, cols: 26, usedRows: 5, usedCols: 3 };

  it('is the box between two corners, or whole lines', () => {
    expect(areaOf({ at: at(4, 3), to: at(2, 1) }, reach)).toEqual({ top: 2, left: 1, bottom: 4, right: 3 });
    expect(areaOf({ at: at(1, 2), to: at(1, 3), lines: 'col' }, reach)).toEqual({ top: 1, left: 2, bottom: 100, right: 3 });
    // What is copied or cleared of a whole column ends with the sheet's own cells.
    expect(usedArea({ at: at(1, 2), to: at(1, 3), lines: 'col' }, reach)).toEqual({ top: 1, left: 2, bottom: 5, right: 3 });
  });

  it('goes with Ctrl to the end of the filled cells, then to the next ones, then to the last', () => {
    const rows = new Set([1, 2, 3, 6, 7]);
    const down = (row: number) => edge(at(row, 1), 'down', { ...reach, usedRows: 9 }, (c) => rows.has(c.row)).row;
    expect([down(1), down(3), down(6), down(7), down(9)]).toEqual([3, 6, 7, 9, 9]);
    expect(edge(at(7, 1), 'up', { ...reach, usedRows: 9 }, (c) => rows.has(c.row)).row).toBe(6);
    // A row that is not read yet does not stop it: the far edge is known.
    expect(edge(at(1, 1), 'down', { ...reach, usedRows: 50_000 }, (c) => (c.row < 200 ? true : null)).row).toBe(50_000);
  });

  it('fills along the side pulled furthest, and only there', () => {
    const from = { top: 2, left: 2, bottom: 3, right: 2 };
    expect(fillArea(from, at(8, 3))).toEqual({ ...from, bottom: 8 });
    expect(fillArea(from, at(3, 6))).toEqual({ ...from, right: 6 });
    expect(fillArea(from, at(1, 2))).toEqual({ ...from, top: 1 });
    expect(fillArea(from, at(3, 2))).toEqual(from);
  });

  it('drops a block of lines in front of a line, and nowhere when it would not move', () => {
    expect(landing(2, 2, 7)).toBe(7);
    expect(landing(5, 1, 1)).toBe(1);
    expect([2, 3, 4].map((to) => landing(2, 2, to))).toEqual([null, null, null]);
  });
});

describe('what is typed', () => {
  it('reads as Excel reads it', () => {
    expect(readTyped('')).toEqual({ v: null });
    expect(readTyped('=SUM(B2:B4)')).toEqual({ v: { f: 'SUM(B2:B4)' } });
    expect(readTyped('1,200.50')).toEqual({ v: 1200.5 });
    expect(readTyped('-3e4')).toEqual({ v: -30_000 });
    expect(readTyped('12.5%')).toEqual({ v: 0.125, look: { format: 'percent' } });
    expect(readTyped('€1,200')).toEqual({ v: 1200, look: { format: 'money', currency: 'EUR' } });
    expect(readTyped('-$5')).toEqual({ v: -5, look: { format: 'money', currency: 'USD' } });
    expect(readTyped('true')).toEqual({ v: true });
    expect(readTyped("'=no")).toEqual({ v: '=no' });
  });

  it('turns a date into the day it is, and leaves an impossible one as words', () => {
    expect(readTyped('2026-01-05')).toEqual({ v: 46_027, look: { format: 'date' } });
    expect(readTyped('2026-01-05 12:00')).toEqual({ v: 46_027.5, look: { format: 'date' } });
    expect(readTyped('5 Jan 2026')).toEqual({ v: 46_027, look: { format: 'date' } });
    expect(readTyped('January 5, 2026')).toEqual({ v: 46_027, look: { format: 'date' } });
    expect(readTyped('2026-02-30')).toEqual({ v: '2026-02-30' });
  });

  it('keeps names that only look like numbers', () => {
    for (const name of ['007', '4111111111111111', '1,20', '+966 50 000', '1.2.3', '=', '-']) expect(readTyped(name), name).toEqual({ v: name });
  });

  it('keeps every word of a CSV as it is', () => {
    for (const word of ['12%', '2026-01-05', '1,200', "'x"]) expect(readTyped(word, { plain: true })).toEqual({ v: word });
  });

  it('reads back what the edit field shows', () => {
    const cells: SheetCell[] = [
      { t: '4,000', k: 'n', v: '4000' },
      { t: '12%', k: 'n', v: '0.12' },
      { t: '5 Jan 2026', k: 'n', v: '2026-01-05' },
      { t: '6,100', k: 'n', v: '6100', f: 'SUM(B2:B4)' },
      { t: '1200', k: 's' },
    ];
    expect(cells.map((c) => editText(c))).toEqual(['4000', '12%', '2026-01-05', '=SUM(B2:B4)', "'1200"]);
    expect(cells.map((c) => readTyped(editText(c), { was: c }).v)).toEqual([4000, 0.12, 46_027, { f: 'SUM(B2:B4)' }, '1200']);
    expect(readTyped('15', { was: cells[1] })).toEqual({ v: 0.15 });
  });
});

describe('the clipboard', () => {
  it('writes and reads rows as Excel does, tabs, quotes and line breaks included', () => {
    const rows = [
      ['a', 'b\tc', ''],
      ['say "hi"', 'two\nlines', '3'],
    ];
    expect(fromTsv(toTsv(rows))).toEqual(rows);
    expect(fromTsv('1\t2\r\n3\t4\r\n')).toEqual([
      ['1', '2'],
      ['3', '4'],
    ]);
    expect(fromTsv('5" pipe\tx')).toEqual([['5" pipe', 'x']]);
  });

  it('takes a formula along, but not what a $ holds, a name, another sheet or words in quotes', () => {
    expect(shiftFormula('SUM(B2:B4)*$C$1+B$2', 1, 1)).toBe('SUM(C3:C5)*$C$1+C$2');
    expect(shiftFormula('LOG10(A1)&"B2"&Q1!A1', 1, 0)).toBe('LOG10(A2)&"B2"&Q1!A2');
    expect(shiftFormula("'Q1 B2'!A1+tax_2", 2, 0)).toBe("'Q1 B2'!A3+tax_2");
    expect(shiftFormula('A1', -1, 0)).toBe('#REF!');
  });

  it('leaves the references of a cut formula where they point, and takes along those to cells that were cut with it', () => {
    const cut = { top: 2, left: 2, bottom: 5, right: 2 };
    const here = (f: string) => movedFormula(f, cut, { down: 4, right: 1, from: null });
    expect(here('SUM(B2:B4)+A1+B$6')).toBe('SUM(C6:C8)+A1+B$6');
    expect(here('$B$3&"B3"&LOG10(B1:B4)')).toBe('$C$7&"B3"&LOG10(B1:B4)');
    expect(here("'Q1 B2'!B3:B4+Notes!B3+tax_2")).toBe("'Q1 B2'!B3:B4+Notes!B3+tax_2");
    // On another sheet, what stayed behind is named with its sheet.
    expect(movedFormula('B3+A1:A2+Notes!C1', cut, { down: 0, right: 0, from: "Q1 'a'" })).toBe("B3+'Q1 ''a'''!A1:A2+Notes!C1");
  });

  it('copies a cell with its look, and puts a block in as one edit', () => {
    expect(copied({ t: '12%', k: 'n', v: '0.12' }, 0, 0, false)).toEqual({ v: 0.12, look: { format: 'percent' } });
    expect(copied({ t: '9', k: 'n', f: 'A1' }, 2, 0, false)).toEqual({ v: { f: 'A3' } });
    const ops = putOps('December', [
      { row: 1, col: 1, v: 0.1, look: { format: 'percent' } },
      { row: 1, col: 2, v: 'x' },
      { row: 2, col: 1, v: 0.2, look: { format: 'percent' } },
    ]);
    expect(ops).toEqual([
      { op: 'set', sheet: 'December', cells: [{ at: 'A1', v: 0.1 }, { at: 'B1', v: 'x' }, { at: 'A2', v: 0.2 }] },
      { op: 'format', sheet: 'December', range: 'A1:A2', format: 'percent' },
    ]);
  });
});
