import type { SheetOp } from '@majarra/shared';
import { type Area, cellName, sameName } from './address.js';
import { mapFormulas, type ValueOf } from './change.js';
import type { Cell, Row } from './grid.js';
import { boxOf, readFormula, reorderFormula, type RowOrder, translateFormula } from './refs.js';
import type { Sheet } from './sheet.js';
import { Impossible, writeNames } from './shift-xml.js';
import { type Table, tablesOf } from './tables.js';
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

const holds = (cell: Cell): boolean => cell.k !== 'z' || cell.f !== null;
const isBlank = (row: Row | undefined): boolean => !row?.cells.some(holds);
/** The rows of a table between its headings and its total row. */
const dataOf = ({ box, header, totals }: Table): readonly [number, number] => [box.r1 + (header ? 1 : 0), box.r2 - (totals ? 1 : 0)];

/**
 * The last row of the list that starts at `from`. A total under it, which reads every row of the
 * list and holds no number of its own, stays where it is, and so does all that comes after.
 */
function listEnd(sheet: Sheet, from: number, tables: readonly Table[], names: ReadonlySet<string>): number {
  const filled = (n: number): number => {
    let at = n;
    while (at >= from && isBlank(sheet.row(at))) at--;
    return at;
  };
  /** The rows of this sheet that a formula reads. */
  const reads = (formula: string): (readonly [number, number])[] =>
    readFormula(formula, names).flatMap((t): (readonly [number, number])[] => {
      if (t.t === 'ref') return t.external || t.toSheet !== null || !sameName(t.sheet ?? sheet.name, sheet.name) ? [] : [[boxOf(t).r1, boxOf(t).r2]];
      const table = t.t === 'table' && !/#This Row/i.test(t.text) ? tables.find((one) => sameName(one.name, t.text.replace(/\[.*$/s, ''))) : undefined;
      return table ? [dataOf(table)] : [];
    });
  const isTotal = (row: Row, n: number): boolean => {
    if (tables.some((t) => t.totals && t.box.r2 === n && dataOf(t)[0] === from)) return true;
    if (row.cells.some((cell) => cell.k === 'n' && cell.f === null)) return false;
    const above = filled(n - 1);
    return row.cells.some((cell) => {
      if (cell.f === null) return false;
      const over = sheet.cell(above, cell.c)?.f;
      // The same formula in every row is a column of the list.
      if (over !== undefined && over !== null && translateFormula(over, n - above, 0, names) === cell.f) return false;
      const spans = reads(cell.f);
      for (let r = from; r <= above; r++) if (!spans.some(([a, b]) => r >= a && r <= b) && !isBlank(sheet.row(r))) return false;
      return true;
    });
  };
  let end = filled(sheet.size.rows);
  /** The first row a total may stand in for all rows below it to belong to it. */
  let latest = end;
  for (let n = end; n > from && n <= latest; n--) {
    const row = sheet.row(n);
    if (!row || isBlank(row)) continue;
    if (isTotal(row, n)) end = filled(n - 1);
    if (row.cells.some((cell) => cell.k === 'n' && cell.f === null)) latest = Math.min(latest, Math.max(0, ...row.cells.flatMap((cell) => (cell.f === null ? [] : reads(cell.f).flatMap(([a, b]) => (a <= n && b >= n ? [] : [b]))))));
  }
  return end;
}

/** The workbook with the list sorted and the rows it takes, or null when they are in that order already. */
export function sortRows(book: Workbook, sheet: Sheet, op: Extract<SheetOp, { op: 'sort' }>, values?: ValueOf): { readonly book: Workbook; readonly area: Area } | null {
  const names = book.nameSet;
  const tables = tablesOf(book.parts, sheet.part);
  const from = Math.max(book.tabOf(sheet).frozenRows, op.header ? 1 : 0) + 1;
  const last = listEnd(sheet, from, tables, names);
  if (from >= last) return null;
  if (sheet.merges.some((box) => box.r2 >= from && box.r1 <= last)) throw new Impossible('Rows with merged cells cannot be sorted.');
  for (const table of tables) {
    const [first, end] = dataOf(table);
    if (table.box.r1 <= last && table.box.r2 >= from && (first !== from || end !== last)) throw new Impossible('A table covers only some of these rows, so they cannot be sorted together.');
  }
  const lines = Array.from({ length: last - from + 1 }, (_, i) => {
    const n = from + i;
    const cell = sheet.cell(n, op.col);
    return { n, key: (cell && cell.f !== null && values?.(sheet.name, n, op.col)) || cell || { k: 'z' as const, v: null } };
  });
  const sign = op.dir === 'asc' ? 1 : -1;
  lines.sort((a, b) => compare(a.key, b.key, sign));
  const moved = new Map(lines.flatMap(({ n }, i): [number, number][] => (n === from + i ? [] : [[n, from + i]])));
  if (moved.size === 0) return null;

  const at = (name: string | null) => book.sheets.findIndex((s) => name !== null && sameName(s.name, name));
  const own = at(sheet.name);
  const order: RowOrder = {
    sheet: sheet.name,
    from,
    last,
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
    return s.with({ rows: rows.with(new Map([...moved].map(([n, to]) => [to, rows.get(n)]))), frame: sortedLinks(s, moved), layout: {} });
  });
  return { book: book.with({ parts, sheets }), area: { sheet: sheet.name, r1: from, c1: 1, r2: last, c2: sheet.size.cols } };
}

/** Links on one cell go where its row went. */
function sortedLinks(sheet: Sheet, moved: ReadonlyMap<number, number>): string {
  const edits = new XmlEdits(sheet.frame);
  for (const link of childrenOf(child(sheet.root, 'hyperlinks'), 'hyperlink')) {
    const m = /^([A-Z]+)(\d+)$/.exec(attr(link.open, 'ref') ?? '');
    const to = moved.get(Number(m?.[2]));
    if (m && to !== undefined) edits.open(link, withAttr(link.open, 'ref', `${m[1] ?? ''}${String(to)}`));
  }
  return edits.toString();
}
