import { type SHEET_LOCKS, SHEET_CELLS_MAX, type SheetSorted } from '@majarra/shared';
import { type Area, inBox } from './address.js';
import { XmlCells } from './cell-xml.js';
import type { Cell, Row, RowTable } from './grid.js';
import type { Sheet } from './sheet.js';
import type { CellResult, SheetProblem, Workbook } from './workbook.js';

/** What the edits of a workbook have in common. */

export type SheetLock = (typeof SHEET_LOCKS)[number];

export interface Refused {
  readonly ok: false;
  readonly problem: SheetProblem;
  readonly lock?: SheetLock;
  /** What went wrong, for the person and the bot that asked. */
  readonly detail?: string;
}

export interface Changed {
  readonly ok: true;
  readonly book: Workbook;
  /** The cells whose content or look is another one now. */
  readonly touched: readonly Area[];
  /** Which rows a sort took, when the sheet holds more than them. */
  readonly sorted?: SheetSorted;
}

/** What a formula came to when the file's own result may be out of date. */
export type ValueOf = (sheet: string, r: number, c: number) => CellResult | undefined;

export const badOp = (detail: string): Refused => ({ ok: false, problem: 'bad_op', detail: detail.slice(0, 300) });
export const locked = (lock: SheetLock): Refused => ({ ok: false, problem: 'sheet_locked', lock });

export function changed(book: Workbook, touched: readonly Area[]): Changed | Refused {
  const cells = book.sheets.reduce((n, sheet) => n + sheet.size.cells, 0);
  return cells > SHEET_CELLS_MAX ? { ok: false, problem: 'too_large', detail: 'A file can hold up to 1,000,000 cells here.' } : { ok: true, book, touched };
}

export interface Put {
  readonly r: number;
  readonly c: number;
  /** Null takes the cell away. */
  readonly cell: Cell | null;
}

/** The sheet with cells put in, replaced or taken away. */
export function put(sheet: Sheet, puts: Iterable<Put>): Sheet {
  const rows = new Map<number, Map<number, Cell | null>>();
  for (const { r, c, cell } of puts) {
    let row = rows.get(r);
    if (!row) rows.set(r, (row = new Map()));
    row.set(c, cell);
  }
  const changes = new Map<number, Row>();
  // A CSV has every line up to its last one.
  if (!sheet.frame) for (let n = sheet.rows.last + 1; n < Math.max(0, ...rows.keys()); n++) changes.set(n, sheet.codec.blank(n));
  for (const [n, cells] of rows) {
    const row = sheet.row(n)?.placed(n) ?? sheet.codec.blank(n);
    const next = [...row.cells.filter((cell) => !cells.has(cell.c)), ...[...cells.values()].filter((cell) => cell !== null)];
    changes.set(n, row.with(next.sort((a, b) => a.c - b.c)));
  }
  return sheet.with({ rows: sheet.rows.with(changes) });
}

/** The sheet's rows with every formula written another way. `loosen`: a shared formula counts from its first cell, which may have moved. */
export function mapFormulas(sheet: Sheet, of: (formula: string, r: number, c: number) => string, loosen = false): RowTable {
  const { codec } = sheet;
  if (!(codec instanceof XmlCells)) return sheet.rows;
  const changes = new Map<number, Row>();
  sheet.rows.each((row, n) => {
    if (!row.formulas) return;
    let differs = false;
    const cells = row.cells.map((cell) => {
      if (cell.f === null) return cell;
      const f = of(cell.f, n, cell.c);
      if (f === cell.f && !(loosen && cell.group)) return cell;
      differs = true;
      return codec.withFormula(cell, f);
    });
    if (differs) changes.set(n, row.with(cells));
  });
  return changes.size > 0 ? sheet.rows.with(changes) : sheet.rows;
}

/** Whether a cell is filled by an array formula or a data table that covers others too. */
export const spilled = (sheet: Sheet, r: number, c: number): boolean => sheet.spills.some((box) => inBox(box, r, c));

/** Why a sheet cannot have this name, or null when it can. */
export function sheetNameProblem(name: string, taken: Iterable<string>): string | null {
  if (name.trim() === '' || name.length > 31) return 'A sheet name has 1 to 31 characters.';
  if (/[[\]:*?/\\]/.test(name)) return 'A sheet name cannot have any of these characters: [ ] : * ? / \\';
  if (/^'|'$/.test(name)) return "A sheet name cannot start or end with '.";
  // eslint-disable-next-line no-control-regex
  if (/[\x00-\x1f]/.test(name)) return 'A sheet name is one line of text.';
  if (name.toLowerCase() === 'history') return 'Excel keeps the name History for itself.';
  return [...taken].some((other) => other.toLowerCase() === name.toLowerCase()) ? `There is already a sheet named ${name}.` : null;
}
