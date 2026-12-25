import { type Box, boxName, colName, parseBox, sameName } from './address.js';
import type { ReadCell, SheetBook } from './book.js';

/** What a sheet holds, for a bot and for a board. */

export interface ReadAsk {
  readonly sheet?: string | undefined;
  readonly range?: string | undefined;
  readonly show?: 'values' | 'formulas' | undefined;
}
export interface SheetTable {
  readonly columns: string[];
  readonly rows: (string | number | null)[][];
}

export const READ_OUT_CHARS_MAX = 40_000;
export const TABLE_ROWS_MAX = 2_000;
const TABLE_COLS_MAX = 200;
const STEP = 100;

const oneLine = (text: string): string => text.replace(/\t/g, ' ').replace(/\r\n|\r|\n/g, '\\n');

function words(cell: ReadCell | null, formulas: boolean): string {
  if (!cell) return '';
  if (formulas) return oneLine(cell.f !== undefined ? `=${cell.f}` : cell.v === null ? '' : typeof cell.v === 'boolean' ? cell.t : String(cell.v));
  return oneLine(cell.stale ? `${cell.t} (out of date)`.trimStart() : cell.t);
}

const sheetOf = (book: SheetBook, name: string | undefined) => {
  const { tabs } = book.info();
  return name === undefined ? tabs[0] : tabs.find((tab) => sameName(tab.name, name));
};

/** The rows of a sheet with their numbers, up to the limit, and what was left out. */
export function readOut(book: SheetBook, ask: ReadAsk): { readonly ok: true; readonly text: string } | { readonly ok: false; readonly detail: string } {
  const { tabs } = book.info();
  const tab = sheetOf(book, ask.sheet);
  const names = tabs.map((t) => `${JSON.stringify(t.name)} (${String(t.rows)} rows, ${String(t.cols)} columns)`).join(', ');
  if (!tab) return { ok: false, detail: `There is no sheet named ${ask.sheet ?? ''}. The sheets are ${names}.` };
  const box = ask.range === undefined ? { r1: 1, c1: 1, r2: tab.rows, c2: tab.cols } : parseBox(ask.range);
  if (!box) return { ok: false, detail: `${ask.range ?? ''} is not a range of a sheet.` };
  const head = [`Sheets: ${names}.`, `Sheet ${JSON.stringify(tab.name)}, ${ask.show === 'formulas' ? 'what is in each cell' : 'as it shows'}:`];
  const last = { r: Math.min(box.r2, tab.rows), c: Math.min(box.c2, tab.cols) };
  if (last.r < box.r1 || last.c < box.c1) return { ok: true, text: [...head, 'There is nothing in these cells.'].join('\n') };
  const out = [...head, ['', ...Array.from({ length: last.c - box.c1 + 1 }, (_, i) => colName(box.c1 + i))].join('\t')];
  let size = out.join('\n').length;
  for (let from = box.r1; from <= last.r; from += STEP) {
    const rows = book.cells(tab.name, { ...box, r1: from, r2: Math.min(from + STEP - 1, last.r) }) ?? [];
    for (const [i, row] of rows.entries()) {
      const n = from + i;
      const cells = row.map((cell) => words(cell, ask.show === 'formulas'));
      const line = [String(n), ...cells.slice(0, cells.findLastIndex((t) => t !== '') + 1)].join('\t');
      if (size + line.length + 1 > READ_OUT_CHARS_MAX) {
        if (n === box.r1) return { ok: true, text: [...out, line.slice(0, READ_OUT_CHARS_MAX - size), `Row ${String(n)} is too long to show whole. Ask for fewer columns.`].join('\n') };
        const rest: Box = { ...box, r1: n, r2: last.r, c2: last.c };
        return { ok: true, text: [...out, `Rows ${String(n)} to ${String(last.r)} are left out. Read ${boxName(rest)} for them.`].join('\n') };
      }
      out.push(line);
      size += line.length + 1;
    }
  }
  return { ok: true, text: out.join('\n') };
}

/** A range as a table, its first row as the names of the columns; null when there is no such sheet or range. */
export function tableOf(book: SheetBook, ask: Pick<ReadAsk, 'sheet' | 'range'>): SheetTable | null {
  const tab = sheetOf(book, ask.sheet);
  const box = ask.range === undefined ? { r1: 1, c1: 1, r2: tab?.rows ?? 0, c2: tab?.cols ?? 0 } : parseBox(ask.range);
  if (!tab || !box) return null;
  const c2 = Math.min(box.c2, tab.cols, box.c1 + TABLE_COLS_MAX - 1);
  const [head, ...rows] = book.cells(tab.name, { ...box, c2, r2: Math.min(box.r2, box.r1 + TABLE_ROWS_MAX) }) ?? [];
  if (!head || c2 < box.c1) return null;
  const taken = new Set<string>();
  const columns = head.map((cell, i) => {
    const name = cell?.t.trim() || colName(box.c1 + i);
    let free = name;
    for (let n = 2; taken.has(free); n++) free = `${name} (${String(n)})`;
    taken.add(free);
    return free;
  });
  return { columns, rows: rows.map((row) => row.map((cell) => (typeof cell?.v === 'boolean' ? cell.t : (cell?.v ?? null)))) };
}
