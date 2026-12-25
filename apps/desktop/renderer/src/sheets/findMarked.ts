import type { MajarraBridge } from '../bridge';
import { sheetRows, type SheetBook } from './api';
import { cellName, type At } from './cells';
import { PAGE_COLS, PAGE_ROWS } from './useSheetRows';

/** The most pages looked through. */
const PAGES_MAX = 60;

/** The next cell a bot changed after this one, and from the start again at the end; null when none is found. */
export async function findMarked(bridge: MajarraBridge, { token, tabs }: SheetBook, from: At & { sheet: string }): Promise<{ sheet: string; at: string } | null> {
  const start = Math.max(0, tabs.findIndex((x) => x.name === from.sheet));
  const order = [...tabs.slice(start), ...tabs.slice(0, start)];
  let first: { sheet: string; at: string } | null = null;
  let left = PAGES_MAX;
  for (const { name, rows, cols } of order) {
    for (let row = 1; row <= rows; row += PAGE_ROWS) {
      const marked: At[] = [];
      for (let col = 1; col <= cols; col += PAGE_COLS) {
        if (left-- <= 0) return first;
        const page = await sheetRows(bridge, { token, sheet: name, view: null, from: row, count: PAGE_ROWS, col, cols: PAGE_COLS });
        if (!page.ok) return first;
        for (const r of page.rows) r.cells.forEach((c, i) => c?.m === 'bot' && marked.push({ row: r.n, col: col + i }));
      }
      marked.sort((a, b) => a.row - b.row || a.col - b.col);
      for (const at of marked) {
        const found = { sheet: name, at: cellName(at) };
        if (name !== from.sheet || at.row > from.row || (at.row === from.row && at.col > from.col)) return found;
        first ??= found;
      }
    }
  }
  return first;
}
