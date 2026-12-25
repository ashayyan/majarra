import type { SheetOp } from '@majarra/shared';
import { type Box, boxName, cellName, colName, inBox, sameName } from './address.js';
import type { Cell, CellKind } from './grid.js';
import { boxOf, readFormula, translateFormula } from './refs.js';
import type { Sheet } from './sheet.js';
import { Impossible } from './shift-xml.js';
import { type Table, tablesOf } from './tables.js';
import type { Workbook } from './workbook.js';

/**
 * Finds the list a sort is about: the filled rows and columns around a cell, as Excel does. An empty
 * row or column ends it. Titles, headings, totals and notes stay where they are.
 */

/** The rows of a list that a sort puts in order, and its columns. */
export interface List {
  readonly from: number;
  readonly last: number;
  readonly c1: number;
  readonly c2: number;
  /** What its first row was taken for, when that row alone does not tell: years may be headings or numbers of a list. */
  readonly first?: 'headings' | 'data' | undefined;
}
type SortOp = Extract<SheetOp, { op: 'sort' }>;

/** Titles over the headings, in rows. */
const TITLES_MAX = 3;
const NAMED_MAX = 3;
const TOTAL = /^(?:(?:grand|sub)[ -]?)?totals?\s*:?$/i;
const NOTE = /^\s*(?:[*†]|(?:notes?|source)\s*:)/i;
const YEARS = { from: 1900, to: 2100 };
const words = (text: string): number => text.trim().split(/\s+/).length;

export const holds = (cell: Cell): boolean => cell.k !== 'z' || cell.f !== null;
/** The rows of a table between its headings and its total row. */
export const dataOf = ({ box, header, totals }: Table): readonly [number, number] => [box.r1 + (header ? 1 : 0), box.r2 - (totals ? 1 : 0)];

export class Lists {
  readonly #tables: readonly Table[];

  constructor(
    private readonly book: Workbook,
    private readonly sheet: Sheet,
    /** What a cell holds, a formula by its result. */
    private readonly known: (cell: Cell, r: number) => Pick<Cell, 'k' | 'v'>,
  ) {
    this.#tables = tablesOf(book.parts, sheet.part);
  }

  /** The list an edit names by a cell of it, or by a column when only one list has it. */
  find(op: SortOp): List {
    return op.row === undefined ? this.only(op) : this.around(op.row, op);
  }

  private around(row: number, op: SortOp): List {
    const at = cellName(row, op.col);
    const table = this.#tables.find(({ box }) => inBox(box, row, op.col));
    let list: List;
    if (table) {
      const [from, last] = dataOf(table);
      list = { from, last, c1: table.box.c1, c2: table.box.c2 };
    } else if (this.filled(row, op.col, op.col).length > 0) list = this.rowsOf(this.regionOf(row, op.col), op);
    else {
      // An empty cell stands for the list it is in, or right above or under.
      const all = this.regions();
      const within = all.filter((one) => inBox(one, row, op.col));
      const near = within.length > 0 ? within : all.filter((one) => inBox({ ...one, r1: one.r1 - 1, r2: one.r2 + 1 }, row, op.col));
      const [box] = near;
      if (!box) throw new Impossible(`There is no list around ${at}. Choose a cell inside the list to sort.`);
      if (near.length > 1) throw new Impossible(`${at} is next to more than one list: ${named(near)}. Choose a cell in the one to sort.`);
      list = this.rowsOf(box, op);
    }
    if (list.from >= list.last) throw new Impossible(`There are fewer than two rows to sort around ${at}.`);
    return list;
  }

  private only(op: SortOp): List {
    const lists = this.regions()
      .filter((box) => box.c1 <= op.col && box.c2 >= op.col)
      .map((box) => ({ box, ...this.rowsOf(box, op) }))
      .filter(({ from, last }) => from < last);
    const [first, ...others] = lists;
    if (!first) throw new Impossible(`There are fewer than two rows to sort in column ${colName(op.col)}.`);
    // The totals of a list may stand apart from it.
    if (others.some(({ box }) => !this.totalsOf(first, box))) throw new Impossible(`Column ${colName(op.col)} runs through more than one list: ${named(lists.map(({ box }) => box))}. Choose a cell in the one to sort.`);
    return first;
  }

  private totalsOf(list: List, box: Box): boolean {
    for (let n = box.r1; n <= box.r2; n++) if (this.filled(n, box.c1, box.c2).some((cell) => cell.f !== null)) return this.totalsUp({ from: list.from, c1: 1, c2: Infinity }, box.r2) <= list.last;
    return false;
  }

  /** The cells of a row that hold something, between two columns. */
  private filled(n: number, c1: number, c2: number): Cell[] {
    return this.sheet.row(n)?.cells.filter((cell) => cell.c >= c1 && cell.c <= c2 && holds(cell)) ?? [];
  }

  /** The smallest block around a cell with nothing in the rows and columns next to it. */
  private regionOf(r: number, c: number): Box {
    const box = { r1: r, r2: r, c1: c, c2: c };
    const near = (n: number) => this.sheet.row(n)?.cells.some((cell) => cell.c >= box.c1 - 1 && cell.c <= box.c2 + 1 && holds(cell)) === true;
    for (let grew = true; grew; ) {
      while (near(box.r1 - 1)) box.r1--;
      while (near(box.r2 + 1)) box.r2++;
      const { c1, c2 } = box;
      for (let n = box.r1; n <= box.r2; n++) {
        const row = this.sheet.row(n);
        const has = (col: number) => {
          const cell = row?.cell(col);
          return cell !== undefined && holds(cell);
        };
        while (has(box.c1 - 1)) box.c1--;
        while (has(box.c2 + 1)) box.c2++;
      }
      grew = box.c1 < c1 || box.c2 > c2;
    }
    return box;
  }

  /** Every block of filled cells, from the top. */
  private regions(): Box[] {
    const out: Box[] = [];
    let open: Box[] = [];
    this.sheet.rows.each((row, n) => {
      open = open.filter((box) => box.r2 >= n);
      for (const cell of row.cells) {
        if (!holds(cell) || open.some((box) => inBox(box, n, cell.c))) continue;
        const box = this.regionOf(n, cell.c);
        open.push(box);
        out.push(box);
      }
    });
    return out;
  }

  private rowsOf(box: Box, op: SortOp): List {
    const header = op.header ?? (op.firstRow !== undefined && box.r1 === 1 ? op.firstRow === 'headings' : undefined);
    const { frozenRows } = this.book.tabOf(this.sheet);
    const { row, first } = this.headings(box, header);
    const from = Math.max(row, frozenRows) + 1;
    return { from, last: this.last(box, from), c1: box.c1, c2: box.c2, ...(header === undefined && row >= frozenRows && { first }) };
  }

  private kindOf(cell: Cell, r: number): CellKind {
    return this.known(cell, r).k;
  }

  /** What a cell without words may name a column with: a year or a date; null for any other. */
  private mark(cell: Cell, r: number): 'year' | 'date' | null {
    const { k, v } = this.known(cell, r);
    if (k !== 'n') return null;
    if (this.book.styles.look(cell.s).date) return 'date';
    return Number.isInteger(Number(v)) && Number(v) >= YEARS.from && Number(v) <= YEARS.to ? 'year' : null;
  }

  /**
   * Whether a row of words, years and dates names the columns: at least one year or date stands over
   * a column of something else. Years that follow each other, or months in order, leave no doubt: any other
   * numbers may be amounts that look like years, and that is said. Over nothing but years the row is one of them.
   */
  private marked(box: Box, n: number): 'yes' | 'maybe' | 'data' | null {
    const cells = this.filled(n, box.c1, box.c2);
    const marks = cells.flatMap((cell) => {
      const mark = this.mark(cell, n);
      return mark ? [{ mark, c: cell.c, v: Number(this.known(cell, n).v) }] : [];
    });
    if (marks.length === 0 || cells.some((cell) => this.kindOf(cell, n) !== 's' && !this.mark(cell, n))) return null;
    // A total is not what a column holds, so formulas count only in a column of nothing else.
    const names = marks.some(({ mark, c }) => {
      const under = Array.from({ length: box.r2 - n }, (_, i) => n + 1 + i).flatMap((r) => this.filled(r, c, c).map((cell) => ({ typed: cell.f === null, other: this.mark(cell, r) !== mark })));
      const typed = under.filter((cell) => cell.typed);
      const told = typed.length > 0 ? typed : under;
      return told.length > 0 && told.filter((cell) => cell.other).length * 2 >= told.length;
    });
    if (!names) return marks.some(({ mark }) => mark === 'year') && cells.length > marks.length ? 'data' : null;
    const [one, two] = marks;
    if (!one || !two) return cells.length === 1 ? null : 'maybe';
    const step = two.v - one.v;
    // Months are 28 to 31 days apart.
    const follows = marks.every(({ v, mark }, i) => {
      const before = marks[i - 1];
      return !before || (mark === before.mark && (mark === 'date' ? Math.sign(v - before.v) === Math.sign(step) : v - before.v === step));
    });
    return follows && (one.mark === 'date' ? step !== 0 : Math.abs(step) === 1) ? 'yes' : 'maybe';
  }

  /** The last row of the headings, titles over them included; the row above the block when it has none. */
  private headings(box: Box, header: boolean | undefined): { readonly row: number; readonly first?: List['first'] } {
    if (header === false) return { row: box.r1 - 1 };
    const row = (n: number) => this.filled(n, box.c1, box.c2);
    const text = (cells: readonly Cell[], n: number) => cells.length > 0 && cells.every((cell) => this.kindOf(cell, n) === 's');
    const bold = (cells: readonly Cell[]) => cells.length > 0 && cells.every((cell) => this.book.styles.look(cell.s).bold);
    /** What the first filled cell under this one holds. */
    const under = ({ c }: Cell, n: number): CellKind | undefined => {
      for (let r = n + 1; r <= box.r2; r++) for (const cell of this.filled(r, c, c)) return this.kindOf(cell, r);
      return undefined;
    };
    let found: { readonly row: number; readonly first?: List['first'] } | null = null;
    let most = 0;
    for (let n = box.r1; n < box.r2 && n <= box.r1 + TITLES_MAX; n++) {
      const cells = row(n);
      const words = text(cells, n);
      // A title has fewer cells than the headings under it.
      if (cells.length >= most * 2) {
        const years = words ? null : this.marked(box, n);
        const over = (words || years === 'yes' || years === 'maybe') && cells.some((cell) => this.kindOf(cell, n) === 's' && !['s', undefined].includes(under(cell, n)));
        const whole = words && cells.length > box.c2 - box.c1 && (n === box.r1 || (n === box.r1 + 1 && header === undefined));
        if (over || whole || years === 'yes' || (bold(cells) && !bold(row(n + 1)))) found = { row: n };
        else if (years === 'maybe') found = { row: n, first: 'headings' };
      }
      most = Math.max(most, cells.length);
    }
    if (found !== null) return found;
    const first = row(box.r1);
    const title = first.length === 1 && text(first, box.r1) && row(box.r1 + 1).length > 1;
    if (header || title) return { row: box.r1 };
    return { row: box.r1 - 1, ...(this.marked(box, box.r1) === 'data' && { first: 'data' }) };
  }

  /** The last row before the totals and notes at the end of a block. */
  private last(box: Box, from: number): number {
    let last = box.r2;
    for (let was = 0; was !== last; ) {
      was = last;
      last = this.totalsUp({ from, c1: box.c1, c2: box.c2 }, last);
      while (last > from && this.isUnder(box, from, last)) last--;
    }
    return last;
  }

  /** A row under a list that is no part of it by what it says: a total that was typed, or a note. */
  private isUnder(box: Box, from: number, n: number): boolean {
    const cells = this.filled(n, box.c1, box.c2);
    const text = cells[0]?.k === 's' ? String(cells[0].v) : '';
    const c = cells[0]?.c ?? 0;
    if (TOTAL.test(text.trim()) && box.c2 > box.c1) return true;
    if (cells.length !== 1 || text === '' || box.c1 === box.c2) return false;
    if (NOTE.test(text) || this.sheet.merges.some((m) => inBox(m, n, c) && m.c2 > m.c1)) return true;
    if (words(text) < 4) return false;
    for (let r = from; r < n; r++) if (String(this.sheet.cell(r, c)?.v ?? '').length >= text.length) return false;
    return true;
  }

  /**
   * The last row of a list that starts at `from` and goes no further than `last`. A total under it,
   * which reads every row of the list and holds no number of its own, stays where it is, and so does
   * all that comes after.
   */
  private totalsUp({ from, c1, c2 }: Pick<List, 'from' | 'c1' | 'c2'>, last: number): number {
    const { sheet } = this;
    const names = this.book.nameSet;
    const cellsOf = (n: number): readonly Cell[] => this.filled(n, c1, c2);
    const filled = (n: number): number => {
      let at = n;
      while (at >= from && cellsOf(at).length === 0) at--;
      return at;
    };
    /** The rows of this sheet that a formula reads. */
    const reads = (formula: string): (readonly [number, number])[] =>
      readFormula(formula, names).flatMap((t): (readonly [number, number])[] => {
        if (t.t === 'ref') return t.external || t.toSheet !== null || !sameName(t.sheet ?? sheet.name, sheet.name) ? [] : [[boxOf(t).r1, boxOf(t).r2]];
        const table = t.t === 'table' && !/#This Row/i.test(t.text) ? this.#tables.find((one) => sameName(one.name, t.text.replace(/\[.*$/s, ''))) : undefined;
        return table ? [dataOf(table)] : [];
      });
    const isTotal = (cells: readonly Cell[], n: number): boolean => {
      if (this.#tables.some((t) => t.totals && t.box.r2 === n && dataOf(t)[0] === from)) return true;
      if (cells.some((cell) => cell.k === 'n' && cell.f === null)) return false;
      const above = filled(n - 1);
      return cells.some((cell) => {
        if (cell.f === null) return false;
        const over = sheet.cell(above, cell.c)?.f;
        // The same formula in every row is a column of the list.
        if (over !== undefined && over !== null && translateFormula(over, n - above, 0, names) === cell.f) return false;
        const spans = reads(cell.f);
        for (let r = from; r <= above; r++) if (!spans.some(([a, b]) => r >= a && r <= b) && cellsOf(r).length > 0) return false;
        return true;
      });
    };
    let end = filled(last);
    /** The first row a total may stand in for all rows below it to belong to it. */
    let latest = end;
    for (let n = end; n > from && n <= latest; n--) {
      const cells = cellsOf(n);
      if (cells.length === 0) continue;
      if (isTotal(cells, n)) end = filled(n - 1);
      if (cells.some((cell) => cell.k === 'n' && cell.f === null)) latest = Math.min(latest, Math.max(0, ...cells.flatMap((cell) => (cell.f === null ? [] : reads(cell.f).flatMap(([a, b]) => (a <= n && b >= n ? [] : [b]))))));
    }
    return end;
  }
}

/** `A1:B4 and A6:B8`, with no more than a few of them by name. */
function named(boxes: readonly Box[]): string {
  const names = boxes.map(boxName);
  const more = names.length - NAMED_MAX;
  const last = more > 0 ? `${more === 1 ? 'one' : more.toLocaleString('en-US')} more` : names[names.length - 1];
  return `${names.slice(0, more > 0 ? NAMED_MAX : -1).join(', ')} and ${last ?? ''}`;
}
