import type { SheetCell, SheetOp } from './api';
import { areaName, cellName, COL_MAX, colName, colNumber, holds, ROW_MAX, type Area, type At } from './cells';
import { editText, readTyped, type Typed } from './typed';

/** The most cells one operation sets, and the most operations one edit holds. */
const SET_MAX = 5_000;
const OPS_MAX = 100;
/** The most cells that can be set as one edit, so that one undo takes them back. */
export const EDIT_CELLS_MAX = SET_MAX * 80;

/** Rows of words as Excel and Google Sheets put them on the clipboard. */
export const toTsv = (rows: readonly (readonly string[])[]): string => rows.map((r) => r.map((t) => (/[\t\n\r"]/.test(t) ? `"${t.replace(/"/g, '""')}"` : t)).join('\t')).join('\n');

/** Reads them back: a field in quotes may hold tabs and line breaks. */
export function fromTsv(text: string): string[][] {
  const rows: string[][] = [[]];
  const src = text.replace(/\r\n?/g, '\n').replace(/\n$/, '');
  const field = /"((?:[^"]|"")*)"(?=[\t\n]|$)|([^\t\n]*)/y;
  for (let at = 0; at <= src.length; at = field.lastIndex + 1) {
    field.lastIndex = at;
    const m = field.exec(src);
    rows.at(-1)?.push(m?.[1] === undefined ? (m?.[2] ?? '') : m[1].replace(/""/g, '"'));
    if (src[field.lastIndex] === '\n') rows.push([]);
  }
  return rows;
}

const PIECE = /"(?:[^"]|"")*"|'(?:[^']|'')*'!|[A-Za-z_\\][\w.\\]*\(|(\$?)([A-Za-z]{1,3})(\$?)(\d{1,7})(?![\w.(!])|[A-Za-z_\\][\w.\\]*/g;

/** A formula as it reads `down` rows and `right` columns from where it was: what has no $ goes along. */
export function shiftFormula(f: string, down: number, right: number): string {
  return f.replace(PIECE, (all: string, fixCol?: string, col?: string, fixRow?: string, row?: string) => {
    if (col === undefined || row === undefined) return all;
    const [c, r] = [colNumber(col) + (fixCol ? 0 : right), Number(row) + (fixRow ? 0 : down)];
    return c < 1 || c > COL_MAX || r < 1 || r > ROW_MAX ? '#REF!' : `${fixCol ?? ''}${colName(c)}${fixRow ?? ''}${String(r)}`;
  });
}

const CELL = /(\$?)([A-Za-z]{1,3})(\$?)(\d{1,7})/g;
const POINTS = /"(?:[^"]|"")*"|(?:'(?:[^']|'')*'|[A-Za-z_\\][\w.\\]*)!\$?\w+(?::\$?\w+)?|[A-Za-z_\\][\w.\\]*\(|(\$?[A-Za-z]{1,3}\$?\d{1,7}(?::\$?[A-Za-z]{1,3}\$?\d{1,7})?|\$?[A-Za-z]{1,3}:\$?[A-Za-z]{1,3}|\$?\d{1,7}:\$?\d{1,7})(?![\w.(!])|[A-Za-z_\\][\w.\\]*/g;

/**
 * A formula that was cut and lands `down` and `right` of where it was. What it points at stays, and only
 * cells that were cut with it go along. `from` is the sheet it left, when it lands on another one.
 */
export function movedFormula(f: string, cut: Area | null, { down, right, from }: { down: number; right: number; from: string | null }): string {
  return f.replace(POINTS, (all: string, points?: string) => {
    if (points === undefined) return all;
    const cells = [...points.matchAll(CELL)].map((m): At => ({ col: colNumber(m[2] ?? ''), row: Number(m[4]) }));
    if (cut && cells.length > 0 && cells.every((at) => holds(cut, at))) {
      return points.replace(CELL, (_, fixCol: string, col: string, fixRow: string, row: string) => `${fixCol}${colName(colNumber(col) + right)}${fixRow}${String(Number(row) + down)}`);
    }
    return from === null ? all : `'${from.replace(/'/g, "''")}'!${all}`;
  });
}

/** What a copied cell is when it lands `down` and `right` of where it was. */
export function copied(cell: SheetCell | null, down: number, right: number, plain: boolean): Typed {
  if (cell?.f !== undefined) return { v: { f: shiftFormula(cell.f, down, right) } };
  const typed = readTyped(editText(cell, plain), { plain });
  const { look } = cell && !plain ? readTyped(cell.t) : typed;
  return typeof typed.v === 'number' && look ? { ...typed, look } : typed;
}

export interface Put extends Typed {
  row: number;
  col: number;
}

/** Cells of a sheet that were cut, and are empty once they are pasted. */
export interface Left {
  sheet: string;
  cells: readonly At[];
}

/** One edit that puts these in their cells, and empties the ones they left. Looks go on in runs down a column, as far as one edit holds them. */
export function putOps(sheet: string, cells: readonly Put[], left: Left = { sheet, cells: [] }): SheetOp[] {
  const ops: SheetOp[] = [];
  for (let i = 0; i < left.cells.length; i += SET_MAX) ops.push({ op: 'set', sheet: left.sheet, cells: left.cells.slice(i, i + SET_MAX).map((at) => ({ at: cellName(at), v: null })) });
  for (let i = 0; i < cells.length; i += SET_MAX) ops.push({ op: 'set', sheet, cells: cells.slice(i, i + SET_MAX).map((c) => ({ at: cellName(c), v: c.v })) });
  const runs: { row: number; col: number; end: number; look: NonNullable<Typed['look']> }[] = [];
  for (const { row, col, look } of [...cells].sort((a, b) => a.col - b.col || a.row - b.row)) {
    const last = runs.at(-1);
    if (!look) continue;
    if (last && last.col === col && last.end === row - 1 && last.look.format === look.format && last.look.currency === look.currency) last.end = row;
    else runs.push({ row, col, end: row, look });
  }
  return [...ops, ...runs.map(({ row, col, end, look }): SheetOp => ({ op: 'format', sheet, range: areaName({ top: row, left: col, bottom: end, right: col }), ...look }))].slice(0, OPS_MAX);
}
