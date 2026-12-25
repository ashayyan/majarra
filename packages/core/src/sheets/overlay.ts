import type { CellIn, SheetOp, SheetSorted } from '@majarra/shared';
import { type Area, type Box, boxName, cellName, parseBox, sameName } from './address.js';
import type { Refused, ValueOf } from './change.js';
import { applyOp, contentOf, isError, withErrors } from './edit.js';
import type { Cell, Row } from './grid.js';
import { type LineShift, shiftFormula, shiftLine } from './refs.js';
import { shiftBox } from './shift-xml.js';
import type { Workbook } from './workbook.js';

/** Lays edits made on one version of a workbook over another version of it. */

export interface Step {
  readonly op: SheetOp;
  readonly before: Workbook;
  readonly after: Workbook;
  readonly touched: readonly Area[];
  readonly sorted?: SheetSorted | undefined;
}

/** One cell that two hands changed. The workbook holds theirs until the person chooses. */
export interface Clash {
  readonly sheet: string;
  readonly r: number;
  readonly c: number;
  readonly mine: CellIn;
}

interface Place {
  readonly sheet: string;
  readonly r: number;
  readonly c: number;
}

/** Where a cell is after lines moved: once, or nowhere when its line is gone. */
export function moved<T extends Place>(at: T, change: LineShift): T[] {
  if (!sameName(at.sheet, change.sheet)) return [at];
  const to = shiftLine(change.axis === 'row' ? at.r : at.c, change);
  return to === null ? [] : [change.axis === 'row' ? { ...at, r: to } : { ...at, c: to }];
}

/** Cells by where they are now, while edits are laid one after the other. */
class Cells<T extends Place> {
  #at = new Map<string, T>();

  readonly #key = ({ sheet, r, c }: Place): string => `${sheet.toLowerCase()} ${String(r)} ${String(c)}`;

  has(place: Place): boolean {
    return this.#at.has(this.#key(place));
  }

  put(cell: T): void {
    this.#at.set(this.#key(cell), cell);
  }

  all(): T[] {
    return [...this.#at.values()];
  }

  /** Follows an edit that moves cells or gives their sheet another name. */
  follow(op: SheetOp): void {
    const next = (cell: T): T[] => {
      if (isLines(op)) return moved(cell, shiftOf(op));
      if (!sameName(cell.sheet, sheetOf(op))) return [cell];
      return op.op === 'deleteSheet' ? [] : op.op === 'renameSheet' ? [{ ...cell, sheet: op.name }] : [cell];
    };
    this.#at = new Map(this.all().flatMap(next).map((cell) => [this.#key(cell), cell]));
  }
}

/** What edits laid one after the other over the same version have to know of the ones before. */
export class Laying {
  readonly clashes = new Cells<Clash>();
  /** Cells an edit was laid on: a later one of the same hand asks nothing about them. */
  readonly mine = new Cells<Place>();
}

export interface Laid {
  readonly ok: true;
  readonly book: Workbook;
  readonly steps: readonly Step[];
  /** Of these edits and the ones laid before them, where they are now. */
  readonly clashes: readonly Clash[];
}

/** Lines that moved in the version below, by sheet. */
export type Shifts = ReadonlyMap<string, readonly LineShift[]>;

export const changedBelow = (detail: string): Refused => ({ ok: false, problem: 'changed', detail });
const MOVED = 'There are unsaved row or column changes on this sheet. Save or discard them first.';

export const isLines = (op: SheetOp): op is Extract<SheetOp, { axis: 'row' | 'col' }> => op.op === 'insert' || op.op === 'delete' || op.op === 'move';

export function shiftOf(op: Extract<SheetOp, { axis: 'row' | 'col' }>): LineShift {
  return op.op === 'move' ? { kind: 'move', sheet: op.sheet, axis: op.axis, from: op.from, count: op.count, to: op.to } : { kind: op.op, sheet: op.sheet, axis: op.axis, at: op.at, count: op.count };
}

/** The change that takes a line change back. */
export function inverse(change: LineShift): LineShift {
  if (change.kind === 'insert') return { ...change, kind: 'delete' };
  if (change.kind === 'delete') return { ...change, kind: 'insert' };
  const { from, count, to } = change;
  return to > from ? { ...change, from: to - count, to: from } : { ...change, from: to, to: from + count };
}

/** The sheet an edit is about; the one it makes for `addSheet`. */
export const sheetOf = (op: SheetOp): string => (op.op === 'addSheet' ? op.name : op.sheet);

const sameContent = (a: Cell | undefined, b: Cell | undefined): boolean => (a?.f ?? null) === (b?.f ?? null) && (a?.f != null || ((a?.k ?? 'z') === (b?.k ?? 'z') && (a?.v ?? null) === (b?.v ?? null)));

export interface CellChange {
  readonly sheet: string;
  readonly r: number;
  readonly c: number;
  readonly was: Cell | undefined;
  readonly now: Cell | undefined;
}

/** The cells whose content or look differs, or null when lines or sheets moved between the two. */
export function cellChanges(before: Workbook, after: Workbook): CellChange[] | null {
  if (before.sheets.length !== after.sheets.length || before.sheets.some((s, i) => s.layout !== after.sheets[i]?.layout || s.name !== after.sheets[i]?.name)) return null;
  const out: CellChange[] = [];
  for (const [i, sheet] of after.sheets.entries()) {
    const old = before.sheets[i];
    if (!old || old.rows === sheet.rows) continue;
    sheet.rows.differing(old.rows, (r, now: Row | undefined, was: Row | undefined) => {
      const columns = new Set([...(now?.cells ?? []), ...(was?.cells ?? [])].map((cell) => cell.c));
      for (const c of columns) {
        const change = { sheet: sheet.name, r, c, was: was?.cell(c), now: now?.cell(c) };
        if (!sameContent(change.was, change.now) || (change.was?.s ?? 0) !== (change.now?.s ?? 0)) out.push(change);
      }
    });
  }
  return out;
}

/** The place where a cell of the version above now is, or null when its line is gone. */
function placeIn(shifts: readonly LineShift[], r: number, c: number): { r: number; c: number } | null {
  let at: { r: number; c: number } | null = { r, c };
  for (const change of shifts) {
    const next: number | null = at && shiftLine(change.axis === 'row' ? at.r : at.c, change);
    at = at === null || next === null ? null : change.axis === 'row' ? { ...at, r: next } : { ...at, c: next };
  }
  return at;
}

export interface LayOptions {
  /** Asks about cells that hold something else than when the edit was made; without it the edit wins. */
  readonly ask: boolean;
  /** Shared by edits that are laid one after the other. */
  readonly laying?: Laying;
  readonly valuesFor: (book: Workbook) => ValueOf;
}

/**
 * Makes the steps again on `target`. Cells are found through `shifts`, and one whose line is gone
 * refuses the whole when `ask` is set, because what was typed there would be lost without a word.
 */
export function layOver(target: Workbook, steps: readonly Step[], shifts: Shifts, { ask, laying = new Laying(), valuesFor }: LayOptions): Laid | Refused {
  let book = target;
  const out: Step[] = [];
  const { clashes, mine } = laying;
  const shifted = new Map([...shifts].map(([name, list]) => [name.toLowerCase(), list]));
  const shiftsOf = (sheet: string) => shifted.get(sheet.toLowerCase()) ?? [];
  const run = (op: SheetOp): Refused | null => {
    const applied = applyOp(book, op, valuesFor(book));
    if (!applied.ok) return changedBelow(applied.detail ?? 'The file changed, so these edits cannot be put into it.');
    out.push({ op, before: book, after: applied.book, touched: applied.touched });
    book = applied.book;
    clashes.follow(op);
    mine.follow(op);
    return null;
  };
  /** A formula as it reads in the version below, after its lines moved. */
  const moveFormula = (formula: string, home: string): string => [...shifted.values()].flat().reduce((f, change) => shiftFormula(f, home, change, book.nameSet), formula);
  for (const step of steps) {
    const { op } = step;
    const own = shiftsOf(sheetOf(op));
    let refused: Refused | null = null;
    if (op.op === 'set' || op.op === 'append' || op.op === 'fill') {
      const changes = cellChanges(step.before, step.after) ?? [];
      const cells: { at: string; v: CellIn }[] = [];
      const errors: { r: number; c: number }[] = [];
      const looks: { r: number; c: number; cell: Cell }[] = [];
      for (const { r, c, was, now } of changes) {
        const place = placeIn(own, r, c);
        if (!place) {
          if (ask) return changedBelow(`${cellName(r, c)} on ${op.sheet} has an unsaved edit, and its row or column was deleted.`);
          continue;
        }
        const cell = { sheet: op.sheet, ...place };
        const wanted = contentOf(now, 0, 0, book.nameSet);
        const v: CellIn = wanted !== null && typeof wanted === 'object' ? { f: moveFormula(wanted.f, op.sheet) } : wanted;
        const there = book.cell(op.sheet, place.r, place.c);
        const past = was && was.f !== null ? { ...was, f: moveFormula(was.f, op.sheet) } : was;
        const wish = now && now.f !== null && v !== null && typeof v === 'object' ? { ...now, f: v.f } : now;
        const asks = clashes.has(cell) || (ask && !mine.has(cell) && !sameContent(there, past) && !sameContent(there, wish));
        if (asks) {
          clashes.put({ ...cell, mine: v });
          continue;
        }
        mine.put(cell);
        cells.push({ at: cellName(place.r, place.c), v });
        if (isError(now)) errors.push(place);
        if (now && now.s !== (was?.s ?? 0)) looks.push({ ...place, cell: now });
      }
      if (cells.length > 0) refused = run({ op: 'set', sheet: op.sheet, cells });
      if (!refused) book = withErrors(book, op.sheet, errors);
      if (!refused && looks.length > 0) book = withLooks(book, op.sheet, looks, step.after);
      const last = out.at(-1);
      if (last && last.after !== book && cells.length > 0) out[out.length - 1] = { ...last, after: book };
    } else if (op.op === 'format') {
      const box = own.reduce<Box | null>((b, change) => b && shiftBox(b, change), parseBox(op.range));
      if (box) refused = run({ ...op, range: boxName(box) });
    } else if (op.op === 'width') {
      const place = placeIn(own, 1, op.col);
      if (place) refused = run({ ...op, col: place.c });
    } else {
      if (own.length > 0) return changedBelow(MOVED);
      refused = run(op);
    }
    if (refused) return refused;
  }
  return { ok: true, book, steps: out, clashes: clashes.all() };
}

/** Gives cells the format and weight they have in another version, whose list of looks may differ. */
function withLooks(book: Workbook, sheet: string, looks: readonly { r: number; c: number; cell: Cell }[], from: Workbook): Workbook {
  let next = book;
  for (const { r, c, cell } of looks) {
    const { code, bold } = from.styles.look(cell.s);
    next = next.withLook(sheet, r, c, { code, bold });
  }
  return next;
}
