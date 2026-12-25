import { SHEET_COL_MAX, type SheetOp, type SheetSorted } from '@majarra/shared';
import { type Area, type Box, boxesMeet, boxName, cellName, colNumber, sameName } from './address.js';
import { mapFormulas, type ValueOf } from './change.js';
import type { Cell, Row } from './grid.js';
import { dataOf, holds, Lists } from './lists.js';
import { reorderFormula, type RowOrder } from './refs.js';
import type { Sheet } from './sheet.js';
import { Impossible, writeNames } from './shift-xml.js';
import { tablesOf } from './tables.js';
import type { Workbook } from './workbook.js';
import { attr, child, childrenOf, withAttr, XmlEdits } from './xml.js';

/** Sorts the rows of a list. Every formula of the file keeps reading the cells it read before, or nothing is sorted. */

const RANKS = { n: 0, s: 1, b: 2, e: 3, z: 4 } as const;
const words = new Intl.Collator('en', { sensitivity: 'accent' });

/** Numbers, then text, then true and false, then errors; empty cells last in both directions. */
function compare(a: Pick<Cell, 'k' | 'v'>, b: Pick<Cell, 'k' | 'v'>, sign: number): number {
  if (a.k !== b.k) return a.k === 'z' ? 1 : b.k === 'z' ? -1 : sign * (RANKS[a.k] - RANKS[b.k]);
  if (typeof a.v === 'string' && typeof b.v === 'string') return sign * words.compare(a.v, b.v);
  return sign * (Number(a.v) - Number(b.v));
}

/**
 * The workbook with one list sorted. `area` is null when it was in that order already, and `sorted`
 * says which rows it took when the sheet holds more than the list or its first row leaves a doubt.
 * Next to other cells only the list's own columns move, else whole rows.
 */
export function sortRows(book: Workbook, sheet: Sheet, op: Extract<SheetOp, { op: 'sort' }>, values?: ValueOf): { readonly book: Workbook; readonly area: Area | null; readonly sorted: SheetSorted | null } {
  const names = book.nameSet;
  const tables = tablesOf(book.parts, sheet.part);
  const known = (cell: Cell, r: number): Pick<Cell, 'k' | 'v'> => (cell.f !== null && values?.(sheet.name, r, cell.c)) || cell;
  const { from, last, c1, c2, first } = new Lists(book, sheet, known).find(op);
  const inside = (c: number): boolean => c >= c1 && c <= c2;
  let beside = false;
  let around = false;
  sheet.rows.each((row, n) => {
    if (n >= from && n <= last) beside ||= row.cells.some((cell) => !inside(cell.c) && holds(cell));
    else if (n !== from - 1) around ||= row.width > 0;
  });
  const sorted = beside || around || first ? { range: boxName({ r1: from, r2: last, c1, c2 }), beside, ...(first && { first }) } : null;
  const moves: Box = beside ? { r1: from, r2: last, c1, c2 } : { r1: from, r2: last, c1: 1, c2: SHEET_COL_MAX };
  if (sheet.merges.some((box) => boxesMeet(box, moves))) throw new Impossible('Rows with merged cells cannot be sorted.');
  for (const table of tables) {
    const [first, end] = dataOf(table);
    if (boxesMeet(table.box, moves) && (first !== from || end !== last || (beside && (table.box.c1 < c1 || table.box.c2 > c2)))) throw new Impossible('A table covers only some of these rows, so they cannot be sorted together.');
  }
  const lines = Array.from({ length: last - from + 1 }, (_, i) => {
    const n = from + i;
    const cell = sheet.cell(n, op.col);
    return { n, key: cell ? known(cell, n) : { k: 'z' as const, v: null } };
  });
  const sign = op.dir === 'asc' ? 1 : -1;
  lines.sort((a, b) => compare(a.key, b.key, sign));
  const moved = new Map(lines.flatMap(({ n }, i): [number, number][] => (n === from + i ? [] : [[n, from + i]])));
  if (moved.size === 0) return { book, area: null, sorted };

  const at = (name: string | null) => book.sheets.findIndex((s) => name !== null && sameName(s.name, name));
  const own = at(sheet.name);
  const order: RowOrder = {
    sheet: sheet.name,
    box: moves,
    to: (n) => moved.get(n) ?? n,
    within: (first, second) => own >= Math.min(at(first), at(second)) && own <= Math.max(at(first), at(second)),
  };
  const follow = (formula: string, home: string, where: string): string => {
    if (!sameName(home, sheet.name) && !formula.includes('!')) return formula;
    const next = reorderFormula(formula, home, order, names);
    if ('lost' in next) throw new Impossible(`${where} uses ${next.lost}, which is only part of the rows to sort. Its result would change, so nothing was sorted.`);
    return next.text;
  };
  // Excel's own names, such as the print area, are about places and not about what stands there.
  const named = book.names.map(({ name, formula, sheet: home }) => (name.startsWith('_xlnm.') ? formula : follow(formula, home ?? '', `The name ${name}`)));
  const { workbookPart } = book.origin;
  const parts = book.workbookRoot && named.length > 0 ? book.parts.with([[workbookPart, writeNames(book.parts.text(workbookPart) ?? '', book.workbookRoot, named)]]) : book.parts;
  const sheets = book.sheets.map((s) => {
    const mine = s.id === sheet.id;
    const rows = mapFormulas(s, (formula, r, c) => follow(formula, s.name, `${mine ? '' : `${s.name}!`}${cellName(r, c)}`), mine);
    if (!mine) return rows === s.rows ? s : s.with({ rows });
    /** The row at `to` with the cells of the list that stood in row `n`. */
    const joined = (n: number, to: number): Row => {
      const row = rows.get(to)?.placed(to) ?? s.codec.blank(to);
      const come = rows.get(n)?.cells.filter((cell) => inside(cell.c)).map((cell) => s.codec.place(cell, to, cell.c)) ?? [];
      return row.with([...row.cells.filter((cell) => !inside(cell.c)), ...come].sort((a, b) => a.c - b.c));
    };
    return s.with({ rows: rows.with(new Map([...moved].map(([n, to]) => [to, beside ? joined(n, to) : rows.get(n)]))), frame: movedLinks(s, moved, moves), layout: {} });
  });
  return { book: book.with({ parts, sheets }), area: { sheet: sheet.name, ...moves, c2: Math.min(moves.c2, sheet.size.cols) }, sorted };
}

/** Links on one cell go where its row went. */
function movedLinks(sheet: Sheet, moved: ReadonlyMap<number, number>, box: Box): string {
  const edits = new XmlEdits(sheet.frame);
  for (const link of childrenOf(child(sheet.root, 'hyperlinks'), 'hyperlink')) {
    const m = /^([A-Z]+)(\d+)$/.exec(attr(link.open, 'ref') ?? '');
    const to = moved.get(Number(m?.[2]));
    if (m && to !== undefined && colNumber(m[1] ?? '') >= box.c1 && colNumber(m[1] ?? '') <= box.c2) edits.open(link, withAttr(link.open, 'ref', `${m[1] ?? ''}${String(to)}`));
  }
  return edits.toString();
}
