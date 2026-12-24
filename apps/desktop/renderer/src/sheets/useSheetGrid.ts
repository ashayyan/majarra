import { useCallback, useEffect, useMemo, useState } from 'react';
import type { MajarraBridge } from '../bridge';
import { useT } from '../i18n';
import type { SheetBook, SheetCell, SheetCells, SheetChanged, SheetOp, SheetTab } from './api';
import { areaName, between, COL_MAX, colName, ROW_MAX, sizeOf, type Area, type At } from './cells';
import { copied, EDIT_CELLS_MAX, fromTsv, putOps, shiftFormula, toTsv, type Put } from './clipboard';
import { COL_W_MAX, COL_W_MIN, mergeAt, mergesOf } from './layout';
import { areaOf, cellOnly, inReach, landing, START, stepped, usedArea, type Reach, type Selection, type Step } from './selection';
import { editText, readTyped, shownAtOnce } from './typed';
import { PAGE_COLS, PAGE_ROWS, useSheetRows, type RowStore } from './useSheetRows';
import { lockWords, problemWords } from './words';

/** Empty lines there are to type in past the last one that holds something. */
const SPARE = { rows: 50, cols: 6 };
const LEAST = { rows: 100, cols: 26 };
/** Cells of a paste shown before main has answered. */
const EARLY_MAX = 2_000;

export interface Editing {
  at: At;
  text: string;
  /** Where the caret is: in the cell or in the formula line. */
  from: 'cell' | 'bar';
  /** Typed over the cell: an arrow then ends it. Opened to change it: an arrow moves the caret. */
  over: boolean;
}

/** What was copied last, so that a formula goes along and not only its answer. */
let lastCopy: { text: string; plain: boolean; left: number; rows: { n: number; cells: (SheetCell | null)[] }[] } | null = null;

export interface GridOptions {
  bridge: MajarraBridge;
  book: SheetBook;
  tab: SheetTab;
  /** A filtered list of the rows; null: every row. */
  view: { id: string; total: number } | null;
  /** The rows that hold headings and stay in sight; null: as the file has it, or as the first row reads. */
  heads?: number | null;
  /** Only to look at. */
  readOnly?: boolean;
  onChange: (ops: SheetOp[]) => Promise<SheetChanged>;
  /** Says why something did not happen; null takes the last word back. */
  onProblem: (why: string | null) => void;
}

export interface SheetGridState {
  token: string;
  tab: SheetTab;
  store: RowStore;
  reach: Reach;
  filtered: boolean;
  heads: number;
  readOnly: boolean;
  merges: readonly Area[];
  selection: Selection;
  area: Area;
  editing: Editing | null;
  select: (next: Selection) => void;
  /** Moves the active cell, or with `extend` the corner across from it. */
  go: (to: At, extend?: boolean) => void;
  step: (way: Step, extend?: boolean) => void;
  begin: (over: string | null, from?: Editing['from']) => void;
  type: (text: string) => void;
  /** The arrows move the caret from now on. */
  caret: () => void;
  /** The formula line goes on with what the cell's field had. */
  toBar: () => void;
  commit: (then?: Step | 'stay', all?: boolean) => void;
  cancel: () => void;
  look: (area: Area) => void;
  cell: (at: At) => SheetCell | null | undefined;
  clear: () => void;
  copy: (data: DataTransfer | null, cut: boolean) => void;
  paste: (text: string) => void;
  /** Fills an area from the choice, or from a part of it. */
  fill: (to: Area, from?: Area) => void;
  move: (axis: 'row' | 'col', from: number, count: number, to: number) => void;
  shift: (way: Step) => void;
  insert: (axis: 'row' | 'col', at: number, count: number) => void;
  remove: (axis: 'row' | 'col', at: number, count: number) => void;
  sort: (col: number, dir: 'asc' | 'desc') => void;
  format: (look: Omit<SheetOp & { op: 'format' }, 'op' | 'sheet' | 'range'>) => void;
  width: (cols: readonly number[], px: number) => void;
}

/** What is chosen, typed and shown in one sheet, and everything that can be done to it. */
export function useSheetGrid({ bridge, book, tab, view, heads: asked = null, readOnly = false, onChange, onProblem }: GridOptions): SheetGridState {
  const t = useT();
  const { token, rev } = book;
  const sheet = tab.name;
  const plain = book.kind === 'csv' || book.kind === 'tsv';
  const store = useSheetRows(bridge, token, sheet, view?.id ?? null, rev);
  const [selection, setSelection] = useState<Selection>(START);
  const [editing, setEditing] = useState<Editing | null>(null);
  /** The column Enter goes back to after a row was filled with Tab. */
  const [home, setHome] = useState<number | null>(null);
  const [area, look] = useState<Area>({ top: 1, left: 1, bottom: 40, right: 12 });
  const filtered = view !== null;
  const merges = useMemo(() => (filtered ? [] : mergesOf(tab)), [filtered, tab]);

  const usedRows = view ? (store.total ?? view.total) : tab.rows;
  const far = { row: Math.max(selection.at.row, selection.to.row), col: Math.max(selection.at.col, selection.to.col) };
  const rows = filtered || readOnly ? Math.max(1, usedRows) : Math.min(ROW_MAX, Math.max(LEAST.rows, usedRows + SPARE.rows, far.row + SPARE.rows / 2));
  const cols = Math.min(COL_MAX, Math.max(LEAST.cols, tab.cols + SPARE.cols, far.col + SPARE.cols));
  const { cols: usedCols } = tab;
  const reach = useMemo(() => ({ rows, cols, usedRows, usedCols }), [rows, cols, usedRows, usedCols]);

  // Words over every column, with rows under them, are headings.
  const first = tab.frozenRows === 0 && tab.rows > 1 && usedCols > 0 ? store.onHand({ top: 1, left: 1, bottom: 1, right: Math.min(usedCols, PAGE_COLS) }) : null;
  const named = first?.[0]?.cells.every((c) => c?.k === 's' && c.t.trim() !== '') === true;
  const heads = filtered ? Math.max(1, tab.frozenRows) : (asked ?? (tab.frozenRows > 0 ? tab.frozenRows : named ? 1 : 0));

  // The page before and the one after are read ahead; the headings are always there.
  const { top, left, bottom, right } = area;
  useEffect(() => {
    if (store.problem !== null) return;
    const pages = { top: Math.max(1, top - PAGE_ROWS), left, bottom: Math.min(bottom + PAGE_ROWS, Math.max(usedRows, 1)), right };
    if (pages.top <= pages.bottom) store.want(pages);
    if (heads > 0) store.want({ top: 1, left, bottom: heads, right });
    if (left > 1) store.want({ top, left: 1, bottom, right: 1 });
  }, [store, store.problem, rev, top, left, bottom, right, usedRows, heads]);

  // ---------- Where the person is ----------

  const select = (next: Selection) => {
    const kept = { ...next, at: inReach(next.at, { rows: filtered || readOnly ? rows : ROW_MAX, cols: COL_MAX }), to: inReach(next.to, { rows: filtered || readOnly ? rows : ROW_MAX, cols: COL_MAX }) };
    const merged = !next.lines && mergeAt(merges, kept.at);
    if (merged && kept.at.row === kept.to.row && kept.at.col === kept.to.col) {
      kept.at = { row: merged.top, col: merged.left };
      kept.to = { row: merged.bottom, col: merged.right };
    }
    setSelection(kept);
    setHome(null);
    onProblem(null);
  };
  const go = (to: At, extend = false) => select(extend ? { at: selection.at, to, lines: selection.lines } : cellOnly(to));
  /** One cell on, past columns that are hidden and past the rest of a merged cell. */
  const next = (from: At, way: Step): At => {
    const merged = mergeAt(merges, from);
    let at = merged ? { row: way === 'down' ? merged.bottom : from.row, col: way === 'right' ? merged.right : from.col } : from;
    do at = stepped(at, way);
    while (tab.widths[String(at.col)] === 0 && at.col > 1 && at.col < cols);
    return at;
  };
  const step = (way: Step, extend = false) => go(next(extend ? selection.to : selection.at, way), extend);

  // ---------- Changes ----------

  const cell = (at: At) => store.cell(at.row, at.col);
  const change = async (ops: SheetOp[]): Promise<boolean> => {
    if (ops.length === 0 || readOnly) return false;
    const answer = await onChange(ops);
    onProblem(answer.ok ? null : problemWords(t, answer));
    return answer.ok;
  };
  /** Lines that move, come or go. False, with the reason said, where they cannot. */
  const lines = async (axis: 'row' | 'col' | null, ops: SheetOp[]): Promise<boolean> => {
    if (filtered && axis === 'row') onProblem(t('sheetNotFiltered'));
    else if (tab.lock) onProblem(lockWords(t, tab.lock));
    else return change(ops);
    return false;
  };
  const put = async (cells: (Put & { early: SheetCell | null })[]) => {
    if (cells.length === 0 || readOnly) return;
    const early = store.put(cells.slice(0, EARLY_MAX).map(({ row: n, col, early: shown }) => ({ n, col, cell: shown })));
    const answer = await onChange(putOps(sheet, cells));
    early.done(answer.ok ? answer.book.rev : null);
    onProblem(answer.ok ? null : problemWords(t, answer));
  };
  /** Every cell of an area that is on the screen's list, by its own row number. */
  const each = <X,>({ top: r1, left: c1, bottom: r2, right: c2 }: Area, make: (n: number, col: number, now: SheetCell | null | undefined, row: number) => X | null): X[] | null => {
    if (sizeOf({ top: r1, left: c1, bottom: r2, right: c2 }) > EDIT_CELLS_MAX) {
      onProblem(t('sheetTooMany'));
      return null;
    }
    const out: X[] = [];
    for (let row = r1; row <= r2; row++) {
      const n = store.number(row);
      if (n === null) {
        onProblem(t('sheetStillReading'));
        return null;
      }
      for (let col = c1; col <= c2; col++) {
        const made = make(n, col, store.cell(row, col), row);
        if (made !== null) out.push(made);
      }
    }
    return out;
  };

  const begin = (over: string | null, from: Editing['from'] = 'cell') => {
    if (readOnly) return;
    const { at } = selection;
    onProblem(null);
    setEditing({ at, from, text: over ?? editText(cell(at), plain), over: over !== null });
  };
  const type = (text: string) => setEditing((now) => now && { ...now, text });
  const caret = () => setEditing((now) => now && { ...now, over: false });
  const toBar = () => setEditing((now) => now && { ...now, from: 'bar', over: false });
  const cancel = () => setEditing(null);

  const commit = (then: Step | 'stay' = 'down', all = false) => {
    if (!editing) return;
    const { at, text } = editing;
    setEditing(null);
    if (all) {
      const typed = each(usedArea(selection, { ...reach, usedRows: Math.max(usedRows, at.row), usedCols: Math.max(usedCols, at.col) }), (n, col, was, row) => {
        const one = readTyped(text, { plain, was });
        const read = typeof one.v === 'object' && one.v !== null ? { v: { f: shiftFormula(one.v.f, row - at.row, col - at.col) } } : one;
        return { row: n, col, ...read, early: shownAtOnce(text, read, was) };
      });
      if (typed) void put(typed);
      return;
    }
    const was = cell(at);
    if (text !== editText(was, plain)) {
      const n = store.number(at.row);
      const typed = readTyped(text, { plain, was });
      if (n !== null) void put([{ row: n, col: at.col, ...typed, early: shownAtOnce(text, typed, was) }]);
    }
    if (then === 'stay') return;
    // Enter after a row of Tabs starts the next one under the first.
    const back = then === 'down' && home !== null ? { row: at.row + 1, col: home } : next(at, then);
    select(cellOnly(back));
    if (then === 'right') setHome(home ?? at.col);
  };

  const clear = () => {
    const gone = each(usedArea(selection, reach), (n, col, now) => (now === null ? null : { row: n, col, v: null, early: null }));
    if (gone) void put(gone);
  };

  const copy = (data: DataTransfer | null, cut: boolean) => {
    if (cut && readOnly) return;
    const from = usedArea(selection, reach);
    if (sizeOf(from) > EDIT_CELLS_MAX) return onProblem(t('sheetTooMany'));
    const keep = (rows: { n: number; cells: (SheetCell | null)[] }[]) => {
      const text = toTsv(rows.map(({ cells }) => cells.map((c) => c?.t ?? '')));
      lastCopy = { text, plain, left: from.left, rows };
      return text;
    };
    const ready = store.onHand(from);
    if (ready && data) {
      data.setData('text/plain', keep(ready));
      if (cut) clear();
      return;
    }
    // From the menu, or more than is on hand: read what is missing, then the clipboard takes it through main.
    void store.load(from).then(async (rows) => {
      if (rows && (await (bridge.copyText?.(keep(rows)) ?? navigator.clipboard.writeText(keep(rows)).then(() => true)))) return cut ? clear() : undefined;
      onProblem(t('sheetCopyFailed'));
    }).catch(() => onProblem(t('sheetCopyFailed')));
  };

  const paste = (text: string) => {
    if (text === '' || readOnly) return;
    const own = lastCopy && lastCopy.text === text.replace(/\r\n/g, '\n') ? lastCopy : null;
    const block: (SheetCells | string[])[] = own ? own.rows.map((r) => r.cells) : fromTsv(text);
    const tall = block.length;
    const wide = Math.max(...block.map((l) => l.length));
    const chosen = areaOf(selection, reach);
    const { top: r, left: c } = chosen;
    // A choice that the copied block fits a whole number of times is filled with it.
    const times = (have: number, size: number) => (have > size && have % size === 0 ? have : size);
    const into: Area = { top: r, left: c, bottom: Math.min(rowsEnd, r + times(chosen.bottom - r + 1, tall) - 1), right: Math.min(COL_MAX, c + times(chosen.right - c + 1, wide) - 1) };
    const cells = each(into, (n, col, was, row) => {
      const [i, j] = [(row - r) % tall, (col - c) % wide];
      const from = block[i]?.[j];
      if (own) {
        const source = (from ?? null) as SheetCell | null;
        const read = copied(source, n - (own.rows[i]?.n ?? n), col - (own.left + j), plain);
        return { row: n, col, ...read, early: source };
      }
      const words = (from ?? '') as string;
      const read = readTyped(words, { plain });
      return { row: n, col, ...read, early: shownAtOnce(words, read, was) };
    });
    if (!cells) return;
    select({ at: { row: r, col: c }, to: { row: into.bottom, col: into.right } });
    void put(cells);
  };
  const rowsEnd = filtered ? rows : ROW_MAX;

  const fill = (to: Area, from = usedArea(selection, reach)) => {
    if (filtered) return onProblem(t('sheetNotFiltered'));
    if (areaName(from) === areaName(to)) return;
    void change([{ op: 'fill', sheet, from: areaName(from), to: areaName(to) }]);
    setSelection({ at: { row: to.top, col: to.left }, to: { row: to.bottom, col: to.right } });
  };

  const move = (axis: 'row' | 'col', from: number, count: number, to: number) => {
    const place = landing(from, count, to);
    if (place === null) return;
    // What is chosen goes along.
    void lines(axis, [{ op: 'move', sheet, axis, from, count, to: place }]).then((ok) => ok && setSelection(shiftedBy(selection, axis, place > from ? place - count - from : place - from)));
  };
  const shift = (way: Step) => {
    const axis = way === 'up' || way === 'down' ? 'row' : 'col';
    const chosen = areaOf(selection, reach);
    const [from, end] = axis === 'row' ? [chosen.top, chosen.bottom] : [chosen.left, chosen.right];
    const all = axis === 'row' ? rows : cols;
    if (end - from + 1 >= all) return;
    const back = way === 'up' || way === 'left';
    if (back ? from > 1 : end < (axis === 'row' ? ROW_MAX : COL_MAX)) move(axis, from, end - from + 1, back ? from - 1 : end + 2);
  };

  const insert = (axis: 'row' | 'col', at: number, count: number) => {
    void lines(axis, [{ op: 'insert', sheet, axis, at, count: Math.min(count, 1000) }]);
  };
  const remove = (axis: 'row' | 'col', at: number, count: number) => {
    if (axis === 'col') return void lines(axis, runs(Array.from({ length: Math.min(count, 1000) }, (_, i) => at + i)).map(([from, many]) => ({ op: 'delete', sheet, axis, at: from, count: many })));
    // In a filtered list only the rows in sight go: each run of them, the last first.
    const numbers = each({ top: at, left: 1, bottom: Math.min(at + count - 1, rows), right: 1 }, (n) => n);
    if (numbers) void lines(null, runs(numbers).reverse().slice(0, 100).map(([from, many]) => ({ op: 'delete', sheet, axis, at: from, count: many })));
  };

  const sort = (col: number, dir: 'asc' | 'desc') => void lines(null, [{ op: 'sort', sheet, col, dir, header: heads > 0 }]);
  const format: SheetGridState['format'] = (how) => {
    const chosen = usedArea(selection, reach);
    if (!filtered) return void change([{ op: 'format', sheet, range: areaName(chosen), ...how }]);
    const numbers = each({ ...chosen, right: chosen.left }, (n) => n);
    if (numbers) void change(runs(numbers).slice(0, 100).map(([from, many]) => ({ op: 'format', sheet, range: areaName({ ...chosen, top: from, bottom: from + many - 1 }), ...how })));
  };
  const width = (some: readonly number[], px: number) => void change(some.slice(0, 100).map((col) => ({ op: 'width', sheet, col, px: between(COL_W_MIN, Math.round(px), COL_W_MAX) })));

  // Another sheet starts at its own first cell, with nothing half typed.
  const [shown, setShown] = useState(sheet);
  if (shown !== sheet) {
    setShown(sheet);
    setSelection(START);
    setEditing(null);
  }
  const stillLook = useCallback((next: Area) => look((was) => (areaName(was) === areaName(next) ? was : next)), []);

  return {
    token, tab, store, reach, filtered, heads, readOnly, merges, selection, editing,
    area: areaOf(selection, reach),
    select, go, step, begin, type, caret, toBar, commit, cancel, cell, clear, copy, paste, fill, move, shift, insert, remove, sort, format, width,
    look: stillLook,
  };
}

const shiftedBy = ({ at, to, lines }: Selection, axis: 'row' | 'col', by: number): Selection => ({ lines, at: { ...at, [axis]: at[axis] + by }, to: { ...to, [axis]: to[axis] + by } });

/** Numbers in order as [first, how many] of each run, no more than 1,000 at a time. */
function runs(numbers: readonly number[]): [number, number][] {
  const out: [number, number][] = [];
  for (const n of numbers) {
    const last = out.at(-1);
    if (last && last[0] + last[1] === n && last[1] < 1000) last[1]++;
    else out.push([n, 1]);
  }
  return out;
}

/** The name of a line for its own words: `B`, or `B to D`. */
export const lineName = (axis: 'row' | 'col', from: number, to: number): string => {
  const one = (n: number) => (axis === 'row' ? String(n) : colName(n));
  return from === to ? one(from) : `${one(from)}:${one(to)}`;
};
