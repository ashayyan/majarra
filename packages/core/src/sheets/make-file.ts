import type { CellIn, SheetOp } from '@majarra/shared';
import { cellName } from './address.js';
import { SheetBook } from './book.js';
import type { SheetCalc } from './calc-text.js';
import { badOp, type Refused, sheetNameProblem } from './change.js';
import { csvField } from './csv.js';
import { type NewSheet, newWorkbook } from './new-workbook.js';
import { leavesTheFile, safeCsvText } from './reach.js';
import { openWorkbook } from './workbook.js';

/** A sheet of a new file. `csv` holds the bytes of a CSV to take its rows from. */
export interface FileSheet extends NewSheet {
  readonly csv?: { readonly name: string; readonly bytes: Uint8Array };
}

const CELLS_AT_ONCE = 5_000;
const isFormula = (v: CellIn | undefined): v is { f: string } => typeof v === 'object' && v !== null;

/** The rows of a CSV with its numbers as numbers. */
function csvRows({ name, bytes }: NonNullable<FileSheet['csv']>): CellIn[][] | Refused {
  const opened = openWorkbook(bytes, name);
  if (!opened.ok) return { ok: false, problem: opened.problem, detail: `${name} cannot be read as a CSV.` };
  const [sheet] = opened.book.sheets;
  const rows: CellIn[][] = [];
  sheet?.rows.each((row, n) => {
    const line: CellIn[] = Array.from({ length: row.width }, () => null);
    for (const cell of row.cells) if (cell.c <= row.width) line[cell.c - 1] = cell.v;
    rows[n - 1] = line;
  });
  return rows;
}

/**
 * The bytes of a new Excel file with every formula worked out, or why it cannot be made. The
 * formulas go in as edits, so one that cannot be read or leaves the file is refused like one typed.
 */
export function makeWorkbook(sheets: readonly FileSheet[], newCalc: () => SheetCalc): { readonly ok: true; readonly bytes: Uint8Array } | Refused {
  const plain: NewSheet[] = [];
  const formulas: SheetOp[] = [];
  for (const sheet of sheets) {
    const problem = sheetNameProblem(sheet.name, plain.map((s) => s.name));
    if (problem) return badOp(problem);
    const read = sheet.csv ? csvRows(sheet.csv) : [];
    if ('ok' in read) return read;
    const rows = [...read, ...sheet.rows];
    const top = sheet.header ? 1 : 0;
    const cells = rows.flatMap((row, r) => row.flatMap((v, c) => (isFormula(v) ? [{ at: cellName(r + 1 + top, c + 1), v }] : [])));
    for (const { at, v } of cells) {
      const leaves = leavesTheFile(v.f);
      if (leaves !== null) return badOp(`The formula in ${at} of ${sheet.name} leaves the file (${leaves}).`);
    }
    for (let i = 0; i < cells.length; i += CELLS_AT_ONCE) formulas.push({ op: 'set', sheet: sheet.name, cells: cells.slice(i, i + CELLS_AT_ONCE) });
    plain.push({ ...sheet, rows: rows.map((row) => row.map((v) => (isFormula(v) ? null : v))) });
  }
  const opened = SheetBook.open(newWorkbook(plain), 'new.xlsx', newCalc);
  if (!opened.ok) return { ok: false, problem: opened.problem };
  try {
    const made = formulas.length > 0 ? opened.book.edit(formulas, null) : undefined;
    return made && !made.ok ? made : { ok: true, bytes: opened.book.bytes() };
  } finally {
    opened.book.dispose();
  }
}

/** A table as a CSV that Excel reads as UTF-8 and runs nothing of. A formula is written as text. */
export function tableCsv(columns: readonly string[], rows: readonly (readonly CellIn[])[]): Uint8Array {
  const field = (v: CellIn): string => {
    const text = v === null ? '' : typeof v === 'object' ? `=${v.f}` : typeof v === 'boolean' ? String(v).toUpperCase() : String(v);
    return csvField(typeof v === 'number' ? text : safeCsvText(text), ',');
  };
  return Buffer.from(`\ufeff${[columns, ...rows].map((row) => row.map(field).join(',')).join('\r\n')}\r\n`, 'utf8');
}
