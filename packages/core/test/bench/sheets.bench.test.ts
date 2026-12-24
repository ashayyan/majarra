import { expect, it } from 'vitest';
import { newWorkbook } from '../../src/index.js';
import { set, sheetBook, shownAt } from '../sheets/helpers.js';

const ROWS = 50_000;
const COLS = 20;

/** Printed, not judged: the machines of CI differ too much for a limit. */
it('prints how fast a workbook of 50,000 rows and 20 columns is', () => {
  const lines: string[] = [];
  const total = (r: number) => ({ f: r === 1 ? 'A1' : `T${String(r - 1)}+A${String(r)}` });
  const plain = Array.from({ length: ROWS }, (_, r) => Array.from({ length: COLS }, (_, c) => (c % 3 === 1 ? `row ${String(r % 500)}` : r * c + 0.5)));
  const files = { values: plain, formulas: plain.map((cells, r) => [...cells.slice(0, COLS - 1), total(r + 1)]) };
  for (const [name, rows] of Object.entries(files)) {
    const bytes = sheetBook(newWorkbook([{ name: 'Big', rows }])).bytes();
    const time = <T>(what: string, run: () => T): T => {
      const start = performance.now();
      const out = run();
      lines.push(`${name}: ${what} ${(performance.now() - start).toFixed(0)} ms`);
      return out;
    };
    const page = (from: number) => ({ sheet: 'Big', view: null, from, count: 200, col: 1, cols: COLS });
    const book = time('open', () => sheetBook(bytes));
    time('first 200 rows', () => book.rows(page(1)));
    time('200 rows in the middle', () => book.rows(page(25_000)));
    time('start the calculator and check the file', () => book.settle());
    time('first edit', () => book.edit([set('Big', { A1: 100 })], null));
    time('second edit', () => book.edit([set('Big', { A2: 100 })], null));
    time('200 rows after it', () => book.rows(page(1)));
    time('insert a row', () => book.edit([{ op: 'insert', sheet: 'Big', axis: 'row', at: 3, count: 1 }], null));
    time('filter', () => book.view('Big', [{ col: 2, text: 'row 7' }]));
    time('bytes to save', () => book.bytes());
    time('undo', () => book.undo());
    expect(shownAt(book, 'Big', 'A2')).toBe('100');
    book.dispose();
  }
  // eslint-disable-next-line no-console -- the numbers are what this file is for
  console.log(lines.join('\n'));
}, 120_000);
