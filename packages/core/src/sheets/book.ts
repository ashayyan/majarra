import { randomUUID } from 'node:crypto';
import { type CellIn, SHEET_MOVE_LINES_MAX, SHEET_MOVES_MAX, type SheetBookView, type SheetCell, type SheetLine, type SheetOp, type SheetResponses, type SheetSorted } from '@majarra/shared';
import { type Area, type Box, boxesMeet, cellName, inBox, parseCell, sameName } from './address.js';
import { FormulaReader, LOOP, type SheetCalc, UNREADABLE } from './calc-text.js';
import { badOp, type Refused, type ValueOf } from './change.js';
import { applyOp, contentOf } from './edit.js';
import { shownFormula } from './formula-text.js';
import type { Cell } from './grid.js';
import { newWorkbook } from './new-workbook.js';
import { cellChanges, changedBelow, type Clash, inverse, isLines, layOver, type Laid, Laying, moved, sheetOf, shiftOf, type Shifts, type Step } from './overlay.js';
import { type LineShift, shiftLine } from './refs.js';
import type { Sheet } from './sheet.js';
import { strangeWord } from './strange-word.js';
import { lockOf } from './structure.js';
import { countValues, type Filter, isoDate, keeps } from './view.js';
import { type CellResult, openWorkbook, type Results, type SheetProblem, type Workbook } from './workbook.js';

/** Null is the person, anything else the bot whose edit it is. */
export type Hand = string | null;

/** The book at one moment. */
interface State {
  readonly book: Workbook;
  readonly clashes: readonly Clash[];
}

/** One edit, which may be many steps, as undo takes it back. */
interface Entry {
  readonly n: number;
  readonly by: Hand;
  readonly batch: string | null;
  readonly steps: readonly Step[];
  readonly before: State;
  readonly after: State;
}

/** An edit that is not in the file on disk. */
type Unsaved = Pick<Entry, 'by' | 'batch' | 'steps' | 'after'>;

interface View {
  readonly id: string;
  readonly sheet: string;
  readonly filters: readonly Filter[];
  readonly rows: readonly number[];
}

/** The unsaved edits of a book, and the cells that wait for a choice, to be made again after a restart. */
export interface SheetDraft {
  readonly ops: readonly SheetOp[];
  readonly clashes: readonly { readonly sheet: string; readonly at: string; readonly mine: CellIn }[];
}

/** A cell for a reader that is not the grid. A date is `v: '2026-01-05'`. */
export interface ReadCell {
  readonly t: string;
  readonly v: string | number | boolean | null;
  /** Its formula, without the equals sign. */
  readonly f?: string;
  /** Only Excel can bring its result up to date. */
  readonly stale: boolean;
}

export type Edited = { readonly ok: true; readonly touched: number; readonly sorted?: readonly SheetSorted[] } | Refused;
type Opened = { readonly ok: true; readonly book: SheetBook } | { readonly ok: false; readonly problem: SheetProblem };

/** What the service adds to the description: the ids and the state of the file on disk. */
export type BookInfo = Omit<SheetBookView, 'token' | 'rev' | 'savesAs' | 'readOnly' | 'draftKept'>;

const HISTORY_MAX = 200;
const SHOWN_MAX = 1000;
const CLASHES_MAX = 200;
/** A kept formula that points at more cells than this is taken as changed by any edit in reach. */
const WATCHED_MAX = 5000;
const LOOP_TEXT = 'This formula points at itself';
const CHOOSE = 'Two edits of the same cells are waiting for a choice. Choose which ones to keep first.';

/**
 * One open file with every hand that edits it: the person's edits, the bots' edits and what other
 * programs write to the file. It does no file work and has no timers; who holds it saves its bytes.
 */
export class SheetBook {
  #state: State;
  /** The state the file on disk has. */
  #disk: State;
  #entries: Entry[] = [];
  #redo: Entry[] = [];
  #count = 0;
  #rev = 0;
  /** The revision in which lines or sheets last moved. */
  #movedAt = 0;
  #moves: BookInfo['moves'] = [];
  /** Changes by bots up to this number are no longer pointed out. */
  #seen = 0;
  #settled = false;
  #marked = false;
  #calc: SheetCalc | null = null;
  #views: View[] = [];
  /** What was looked for last: going from one hit to the next reads the sheet once. */
  #found: { state: State; sheet: string; rows: readonly number[] | null; find: string; hits: { row: number; col: number }[] } | null = null;
  #ready: { bytes: Uint8Array; commit: () => number } | null = null;

  private constructor(
    readonly name: string,
    book: Workbook,
    private readonly newCalc: () => SheetCalc,
  ) {
    this.#state = { book, clashes: [] };
    this.#disk = this.#state;
  }

  static open(bytes: Uint8Array, name: string, newCalc: () => SheetCalc): Opened {
    const opened = openWorkbook(bytes, name);
    return opened.ok ? { ok: true, book: new SheetBook(name, opened.book, newCalc) } : opened;
  }

  /** A new workbook with one empty sheet. */
  static create(name: string, newCalc: () => SheetCalc): SheetBook {
    const opened = openWorkbook(newWorkbook([{ name: 'Sheet1', rows: [] }]), name);
    if (!opened.ok) throw new Error(opened.problem);
    return new SheetBook(name, opened.book, newCalc);
  }

  get rev(): number {
    return this.#rev;
  }

  get dirty(): boolean {
    return this.#state !== this.#disk;
  }

  info(): BookInfo {
    const { book, clashes } = this.#state;
    const notes: BookInfo['notes'] = [];
    if (book.kind === 'xlsm') notes.push('macros_kept');
    if (this.#marked) notes.push('functions_kept');
    if (book.links) notes.push('external_links');
    if (book.origin.csv) notes.push('csv_no_formulas');
    if (book.origin.csv?.encoding === 'windows-1252') notes.push('encoding_1252');
    return {
      name: this.name,
      kind: book.kind,
      tabs: book.sheets.filter((s) => !s.hidden).map((s) => ({ ...book.tabOf(s), lock: lockOf(book, s) })),
      dirty: this.dirty,
      undo: this.#entries.some((e) => e.by === null),
      redo: this.#redo.length > 0,
      moves: this.#moves,
      clashes: clashes.slice(0, CLASHES_MAX).map((clash) => {
        const cell = book.cell(clash.sheet, clash.r, clash.c);
        return { sheet: clash.sheet, at: cellName(clash.r, clash.c), mine: this.wordsOf(clash).slice(0, SHOWN_MAX), theirs: (cell ? this.shownAt(clash.sheet, clash.r, cell) : '').slice(0, SHOWN_MAX) };
      }),
      notes,
    };
  }

  private wordsOf({ mine }: Clash): string {
    if (mine === null) return '';
    if (typeof mine === 'object') return `=${shownFormula(mine.f)}`;
    return typeof mine === 'boolean' ? String(mine).toUpperCase() : String(mine);
  }

  /**
   * Starts the calculator when there is something to calculate, and compares its results with the
   * ones in the file. True when that changed what the book shows.
   */
  settle(): boolean {
    if (this.#settled) return false;
    this.#settled = true;
    const { book } = this.#state;
    if (!hasFormulas(book)) return false;
    const calc = this.calc();
    this.#state = { ...this.#state, book: this.judged(calc, book) };
    this.#disk = this.#state;
    calc.use(this.#state.book);
    this.#rev++;
    return true;
  }

  /** The book with every cell marked that only Excel can work out. */
  private judged(calc: SheetCalc, book: Workbook): Workbook {
    const kept = calc.check(book);
    this.#marked = kept.length > 0;
    if (!this.#marked) return book;
    const mark = book.unsettled ? 'stale' : 'kept';
    return book.noted((cell) => ({ ...cell, mark }), kept).asOpened();
  }

  private calc(): SheetCalc {
    return (this.#calc ??= this.newCalc());
  }

  /** What a cell comes to now. */
  private resultOf(sheet: string, r: number, cell: Cell): CellResult & { readonly stale: boolean } {
    if (cell.f === null || cell.mark || !this.#calc) return { k: cell.k, v: cell.v, stale: cell.mark === 'stale' };
    return this.#calc.value(sheet, r, cell.c) ?? { k: cell.k, v: cell.v, stale: false };
  }

  private shownAt(sheet: string, r: number, cell: Cell): string {
    const result = this.resultOf(sheet, r, cell);
    return result.v === LOOP ? LOOP_TEXT : this.#state.book.shown(cell, result);
  }

  /** A sheet to show, with the calculator started when a formula in these rows came without a result. */
  private sheet(name: string, from = 1, count = Infinity): Sheet | undefined {
    const sheet = this.#state.book.sheet(name);
    if (!sheet || this.#settled) return sheet;
    for (let r = from; r < from + count && r <= sheet.size.rows; r++) {
      const row = sheet.row(r);
      if (!row?.formulas || !row.cells.some((cell) => cell.f !== null && cell.k === 'z')) continue;
      this.settle();
      break;
    }
    return this.#state.book.sheet(name);
  }

  rows(ask: { sheet: string; view: string | null; from: number; count: number; col: number; cols: number }): SheetResponses['sheets.rows'] | null {
    const view = ask.view === null ? undefined : this.#views.find((v) => v.id === ask.view && sameName(v.sheet, ask.sheet));
    // A view was made from the whole sheet, so its formulas have their results.
    const now = view ? this.#state.book.sheet(ask.sheet) : this.sheet(ask.sheet, ask.from, ask.count);
    if (!now) return null;
    const { clashes } = this.#state;
    const total = view ? view.rows.length : now.size.rows;
    const rows: SheetResponses['sheets.rows']['rows'] = [];
    for (let i = ask.from; i < ask.from + ask.count && i <= total; i++) {
      const n = view ? (view.rows[i - 1] ?? 0) : i;
      const row = now.row(n);
      const cells = Array.from({ length: ask.cols }, (_, k): SheetCell | null => {
        const cell = row?.cell(ask.col + k);
        const clash = clashes.length > 0 && clashes.some((x) => x.r === n && x.c === ask.col + k && sameName(x.sheet, now.name));
        return cell || clash ? this.cellFor(now.name, n, cell, clash) : null;
      });
      rows.push({ n, cells });
    }
    return { rev: this.#rev, total, rows };
  }

  private cellFor(sheet: string, r: number, cell: Cell | undefined, clash: boolean): SheetCell | null {
    if (!cell) return { t: '', k: 's', m: 'clash' };
    const { book } = this.#state;
    const result = this.resultOf(sheet, r, cell);
    const look = book.styles.look(cell.s);
    const m = clash ? 'clash' : result.stale ? 'stale' : cell.mark ? 'kept' : cell.bot !== undefined && cell.bot > this.#seen ? 'bot' : undefined;
    if (result.k === 'z' && cell.f === null && !look.bold && !m) return null;
    const t = this.shownAt(sheet, r, cell).slice(0, SHOWN_MAX);
    const x = cell.f !== null && (result.v === '#NAME?' || (result.stale && result.k === 'z')) ? strangeWord(book, cell.f) : null;
    const v = editText(cell, result, look.date && !book.date1904, book.csv);
    return {
      t,
      k: result.k === 'z' ? 's' : result.k,
      ...(cell.f === null ? {} : { f: shownFormula(cell.f).slice(0, 8192) }),
      ...(v === null || v === t ? {} : { v: v.slice(0, 32_767) }),
      ...(m ? { m } : {}),
      ...(x ? { x } : {}),
      ...(look.bold ? { b: true as const } : {}),
    };
  }

  /** `base` is the revision the edit was made on; it is refused when lines moved since then. */
  edit(ops: readonly SheetOp[], by: Hand, { base = this.#rev, batch = null }: { base?: number; batch?: string | null } = {}): Edited {
    if (base < this.#movedAt) return changedBelow('The rows or columns moved since then. Look again and repeat the edit.');
    this.settle();
    const { clashes } = this.#state;
    if (clashes.length > 0 && ops.some((op) => op.op === 'sort' || op.op === 'renameSheet' || op.op === 'deleteSheet')) return badOp(CHOOSE);
    const made = this.make(this.#state.book, ops);
    if (!made.ok) return made;
    let left = clashes;
    for (const { op, touched } of made.steps) {
      if (isLines(op)) left = left.flatMap((clash) => moved(clash, shiftOf(op)));
      else if (by === null && op.op !== 'format') left = left.filter((x) => !touched.some((area) => sameName(area.sheet, x.sheet) && inBox(area, x.r, x.c)));
    }
    this.push(by, batch, made.steps, { book: made.book, clashes: left });
    this.#redo = [];
    return { ok: true, touched: cellsIn(made.steps), ...sortedIn(made.steps) };
  }

  /** Runs edits on a version of the book and works it out, or says why it cannot. */
  private make(start: Workbook, ops: readonly SheetOp[]): { ok: true; book: Workbook; steps: Step[] } | Refused {
    let book = start;
    const steps: Step[] = [];
    const typed: { sheet: string; r: number; c: number }[] = [];
    const refuse = (refused: Refused): Refused => {
      this.show(this.#state.book);
      return refused;
    };
    for (const op of ops) {
      if (!isContent(op) && typed.length > 0) {
        const unread = this.unread(book, typed.splice(0));
        if (unread) return refuse(unread);
      }
      const applied = applyOp(book, op, op.op === 'sort' ? this.valuesFor(book) : undefined);
      if (!applied.ok) return refuse(applied);
      steps.push({ op, before: book, after: applied.book, touched: applied.touched, sorted: applied.sorted });
      book = applied.book;
      if (isContent(op)) for (const area of applied.touched) for (const place of formulasIn(book, area)) typed.push(place);
    }
    const unread = typed.length > 0 ? this.unread(book, typed) : null;
    if (unread) return refuse(unread);
    const marked = this.restale(start, book, steps.some((s) => !isContent(s.op) && s.op.op !== 'format' && s.op.op !== 'width' && s.op.op !== 'addSheet' && s.op.op !== 'renameSheet'));
    const last = steps.at(-1);
    if (last && marked !== book) steps[steps.length - 1] = { ...last, after: marked };
    this.show(marked);
    return { ok: true, book: marked, steps };
  }

  /** Has the calculator work out this version. */
  private show(book: Workbook): void {
    if (this.#calc || hasFormulas(book)) this.calc().use(book);
  }

  private valuesFor(book: Workbook): ValueOf {
    this.show(book);
    return (sheet, r, c) => this.#calc?.value(sheet, r, c);
  }

  /** A formula that was typed and cannot be read is refused: Excel would throw it out of the file. */
  private unread(book: Workbook, typed: readonly { sheet: string; r: number; c: number }[]): Refused | null {
    this.show(book);
    for (const { sheet, r, c } of typed) if (this.#calc?.value(sheet, r, c)?.v === UNREADABLE) return badOp(`The formula in ${cellName(r, c)} cannot be read: =${shownFormula(book.cell(sheet, r, c)?.f ?? '')}`);
    return null;
  }

  /**
   * Marks the results only Excel can bring up to date: all of them when lines moved, else the ones
   * that point at a cell which holds or shows something else now.
   */
  private restale(before: Workbook, after: Workbook, moved: boolean): Workbook {
    if (!this.#marked) return after;
    const kept: { sheet: Sheet; r: number; cell: Cell }[] = [];
    for (const sheet of after.sheets) {
      const spilled = new Set(sheet.spills.flatMap((box) => Array.from({ length: box.r2 - box.r1 + 1 }, (_, i) => box.r1 + i)));
      sheet.rows.each((row, r) => {
        if (row.formulas || spilled.has(r)) for (const cell of row.cells) if (cell.mark === 'kept') kept.push({ sheet, r, cell });
      });
    }
    if (kept.length === 0) return after;
    const stale = moved ? kept : this.changedInputs(before, after, kept);
    const areas = stale.map(({ sheet, r, cell }): Area => ({ sheet: sheet.name, r1: r, r2: r, c1: cell.c, c2: cell.c }));
    return areas.length > 0 ? after.noted((cell) => ({ ...cell, mark: 'stale' }), areas) : after;
  }

  private changedInputs(before: Workbook, after: Workbook, kept: readonly { sheet: Sheet; r: number; cell: Cell }[]): typeof kept {
    const changes: Area[] = (cellChanges(before, after) ?? []).filter((x) => x.was?.k !== x.now?.k || x.was?.v !== x.now?.v || x.was?.f !== x.now?.f).map((x) => ({ sheet: x.sheet, r1: x.r, r2: x.r, c1: x.c, c2: x.c }));
    if (changes.length === 0) return [];
    const reader = new FormulaReader(after);
    const watched = kept.map((k) => {
      const box = k.sheet.spills.find((b) => inBox(b, k.r, k.cell.c));
      const own = box ? k.sheet.cell(box.r1, box.c1) : k.cell;
      return { ...k, formula: reader.read(own?.f ?? '', k.sheet.name, box?.r1 ?? k.r, own?.c ?? k.cell.c) };
    });
    const inputs = new Map<string, { sheet: string; r: number; c: number }>();
    const large = (area: Area) => (area.r2 - area.r1 + 1) * (area.c2 - area.c1 + 1) > WATCHED_MAX;
    for (const { formula } of watched) for (const area of formula.areas) if (!large(area)) for (const place of formulasIn(after, area)) inputs.set(`${place.sheet} ${String(place.r)} ${String(place.c)}`, place);
    const read = (book: Workbook) => {
      this.show(book);
      return new Map([...inputs].map(([key, { sheet, r, c }]) => [key, this.#calc?.value(sheet, r, c)?.v]));
    };
    const old = read(before);
    for (const [key, v] of read(after)) {
      const place = inputs.get(key);
      if (place && v !== old.get(key)) changes.push({ sheet: place.sheet, r1: place.r, r2: place.r, c1: place.c, c2: place.c });
    }
    // One kept formula may use another.
    const stale: typeof watched = [];
    let rest = watched;
    for (let found = true; found; ) {
      const hit = rest.filter(({ formula }) => formula.roams || formula.areas.some((area) => large(area) || changes.some((x) => sameName(x.sheet, area.sheet) && boxesMeet(x, area))));
      rest = rest.filter((k) => !hit.includes(k));
      stale.push(...hit);
      for (const { sheet, r, cell } of hit) changes.push({ sheet: sheet.name, r1: r, r2: r, c1: cell.c, c2: cell.c });
      found = hit.length > 0;
    }
    return stale;
  }

  private push(by: Hand, batch: string | null, steps: readonly Step[], after: State): void {
    const n = ++this.#count;
    let next = after;
    if (by !== null) {
      const areas = steps.flatMap((s) => (isContent(s.op) || s.op.op === 'format' ? s.touched : []));
      // Places move with later steps of the same edit, so only an edit of cells alone is pointed out.
      if (areas.length > 0 && steps.every((s) => isContent(s.op) || s.op.op === 'format' || s.op.op === 'width')) next = { ...after, book: after.book.noted((cell) => ({ ...cell, bot: n }), areas) };
    }
    this.#entries.push({ n, by, batch, steps, before: this.#state, after: next });
    if (this.#entries.length > HISTORY_MAX) this.#entries.shift();
    this.go(next, steps, { own: by === null, lines: linesOf(steps) });
  }

  /** Goes to a state, with everything that depends on where rows are. */
  private go(next: State, steps: readonly Step[] | null, { own, lines }: { own: boolean; lines: Lines }): void {
    const before = this.#state.book;
    this.#state = next;
    this.#rev++;
    this.show(next.book);
    this.#ready = null;
    if (before.sheets.every((s) => s.layout === next.book.sheet(s.name)?.layout)) return;
    this.#movedAt = this.#rev;
    const moves = before.sheets.filter((s) => s.layout !== next.book.sheet(s.name)?.layout).map(({ name }) => ({ rev: this.#rev, sheet: name, own, lines: told(lines, name) }));
    this.#moves = [...this.#moves, ...moves].slice(-SHEET_MOVES_MAX);
    this.#views = this.#views.flatMap((view) => {
      let filters: readonly Filter[] = view.filters;
      let { sheet } = view;
      for (const { op } of steps ?? []) {
        if (op.op === 'renameSheet' && sameName(op.sheet, sheet)) sheet = op.name;
        if (!isLines(op) || op.axis === 'row' || !sameName(op.sheet, sheet)) continue;
        filters = filters.flatMap((f) => {
          const col = shiftLine(f.col, shiftOf(op));
          return col === null ? [] : [{ ...f, col }];
        });
      }
      const rows = this.filtered(sheet, filters);
      return rows ? [{ ...view, sheet, filters, rows }] : [];
    });
  }

  /** Takes back the person's last edit, makes it again, or takes back one change of a bot. */
  undo({ redo = false, batch }: { redo?: boolean; batch?: string } = {}): Edited {
    if (redo) return this.again();
    const at = this.#entries.findLastIndex((e) => (batch === undefined ? e.by === null : e.batch === batch));
    const entry = this.#entries[at];
    if (!entry) return badOp(batch === undefined ? 'There is nothing to undo.' : 'That change is no longer in the history.');
    const later = this.#entries.slice(at + 1);
    const back = goneBack(entry.steps);
    let lines: Lines = back;
    let state = entry.before;
    const kept: Entry[] = [];
    if (later.length > 0) {
      if (!back) return changedBelow('Later edits build on this one, so it cannot be taken back alone.');
      let shifts: Shifts = back;
      for (const next of later) {
        const laid = layOver(state.book, next.steps, shifts, { ask: false, valuesFor: (book) => this.valuesFor(book) });
        if (!laid.ok) {
          this.show(this.#state.book);
          return laid;
        }
        shifts = afterSteps(shifts, next.steps);
        const after: State = { book: next.by === null ? laid.book : this.pointedOut(laid, next.n), clashes: allMoved(next.after.clashes, shifts) };
        kept.push({ ...next, steps: laid.steps, before: state, after });
        state = after;
      }
      lines = shifts;
    }
    this.#entries = [...this.#entries.slice(0, at), ...kept];
    if (batch === undefined) this.#redo.push(entry);
    this.go(state, null, { own: batch === undefined, lines });
    return { ok: true, touched: cellsIn(entry.steps) };
  }

  private pointedOut(laid: Laid, n: number): Workbook {
    return laid.book.noted((cell) => ({ ...cell, bot: n }), laid.steps.flatMap((s) => (isContent(s.op) || s.op.op === 'format' ? s.touched : [])));
  }

  private again(): Edited {
    const entry = this.#redo.pop();
    if (!entry) return badOp('There is nothing to do again.');
    if (this.#state === entry.before) {
      this.#entries.push(entry);
      this.go(entry.after, entry.steps, { own: true, lines: linesOf(entry.steps) });
      return { ok: true, touched: cellsIn(entry.steps) };
    }
    const laid = layOver(this.#state.book, entry.steps, new Map(), { ask: false, valuesFor: (book) => this.valuesFor(book) });
    if (!laid.ok) {
      this.show(this.#state.book);
      return laid;
    }
    this.push(null, null, laid.steps, { book: laid.book, clashes: this.#state.clashes });
    return { ok: true, touched: cellsIn(laid.steps) };
  }

  /** Shows only the rows that match; the file stays as it is. No filters gives the whole sheet back. */
  view(sheet: string, filters: readonly Filter[]): SheetResponses['sheets.view'] | null {
    const now = this.sheet(sheet);
    if (!now) return null;
    this.#views = this.#views.filter((v) => !sameName(v.sheet, now.name));
    if (filters.length === 0) return { view: null, total: now.size.rows };
    const rows = this.filtered(now.name, filters) ?? [];
    const view = { id: randomUUID(), sheet: now.name, filters, rows };
    this.#views.push(view);
    return { view: view.id, total: rows.length };
  }

  private filtered(sheet: string, filters: readonly Filter[]): number[] | null {
    const now = this.#state.book.sheet(sheet);
    if (!now) return null;
    const heads = this.heads(now);
    const out: number[] = [];
    for (let r = 1; r <= now.size.rows; r++) {
      const row = r > heads ? now.row(r) : undefined;
      const fits = filters.every((filter) => {
        const cell = row?.cell(filter.col);
        const v = cell ? this.resultOf(now.name, r, cell).v : null;
        return keeps(filter, { text: cell ? this.shownAt(now.name, r, cell).slice(0, SHOWN_MAX) : '', number: typeof v === 'number' ? v : null });
      });
      if (r <= heads || fits) out.push(r);
    }
    return out;
  }

  /** The rows that stay in sight above a filtered list: the frozen ones, or the first. */
  private heads(sheet: Sheet): number {
    return Math.max(1, this.#state.book.tabOf(sheet).frozenRows);
  }

  values(sheet: string, col: number, find = ''): SheetResponses['sheets.values'] | null {
    const now = this.sheet(sheet);
    if (!now) return null;
    const texts: string[] = [];
    for (let r = this.heads(now) + 1; r <= now.size.rows; r++) {
      const cell = now.cell(r, col);
      texts.push(cell ? this.shownAt(now.name, r, cell).slice(0, SHOWN_MAX) : '');
    }
    return countValues(texts, find);
  }

  /** The next cell of a sheet, or of its filtered list, that shows these words; past the last one it starts again. */
  find({ sheet, view, find, row, col, way }: { sheet: string; view: string | null; find: string; row: number; col: number; way: 'here' | 'next' | 'back' }): SheetResponses['sheets.find'] | null {
    const now = this.sheet(sheet);
    if (!now) return null;
    const hits = this.hits(now, this.#views.find((v) => v.id === view && sameName(v.sheet, now.name))?.rows ?? null, find.toLowerCase());
    if (hits.length === 0) return { total: 0, hit: null };
    const far = (hit: { row: number; col: number }) => hit.row - row || hit.col - col;
    const ahead = way === 'back' ? hits.findLastIndex((hit) => far(hit) < 0) : hits.findIndex((hit) => (way === 'here' ? far(hit) >= 0 : far(hit) > 0));
    const nth = ahead >= 0 ? ahead : way === 'back' ? hits.length - 1 : 0;
    const hit = hits[nth];
    return { total: hits.length, hit: hit ? { ...hit, nth: nth + 1 } : null };
  }

  private hits(sheet: Sheet, rows: readonly number[] | null, find: string): { row: number; col: number }[] {
    const was = this.#found;
    if (was?.state === this.#state && was.sheet === sheet.name && was.rows === rows && was.find === find) return was.hits;
    const hits: { row: number; col: number }[] = [];
    for (let row = 1; row <= (rows?.length ?? sheet.size.rows); row++) {
      const r = rows ? (rows[row - 1] ?? 0) : row;
      for (const cell of sheet.row(r)?.cells ?? []) if (this.shownAt(sheet.name, r, cell).toLowerCase().includes(find)) hits.push({ row, col: cell.c });
    }
    this.#found = { state: this.#state, sheet: sheet.name, rows, find, hits };
    return hits;
  }

  /** The edits from the file on disk to now, or null when they cannot be told as edits. */
  private unsaved(): readonly Unsaved[] | null {
    if (!this.dirty) return [];
    const from = this.#entries.findIndex((e) => e.before === this.#disk);
    if (from >= 0) return this.#entries.slice(from);
    // The history starts later than the file, or goes back to before it.
    const [first] = this.#entries;
    const gap = first && stepsBetween(this.#disk.book, first.before.book);
    if (gap) return [{ by: null, batch: null, steps: gap, after: first.before }, ...this.#entries];
    const all = stepsBetween(this.#disk.book, this.#state.book);
    return all && [{ by: null, batch: null, steps: all, after: this.#state }];
  }

  /** The unsaved edits, to be made again after a restart, or null when they cannot be told as edits. */
  pending(): SheetOp[] | null {
    return this.unsaved()?.flatMap((e) => e.steps.map((s) => s.op)) ?? null;
  }

  /** What to keep of the unsaved edits, or null when they cannot be told as edits. */
  draft(): SheetDraft | null {
    const ops = this.pending();
    return ops && { ops, clashes: this.#state.clashes.map(({ sheet, r, c, mine }) => ({ sheet, at: cellName(r, c), mine })) };
  }

  /** Makes the edits of a draft again, as one edit of the person's. */
  restore({ ops, clashes }: SheetDraft): Edited {
    const made: Edited = ops.length > 0 ? this.edit(ops, null) : { ok: true, touched: 0 };
    if (!made.ok) return made;
    const open = clashes.flatMap(({ sheet, at, mine }) => {
      const place = parseCell(at);
      return place && this.#state.book.sheet(sheet) ? [{ sheet, ...place, mine }] : [];
    });
    if (open.length > 0) this.push(null, null, [], { book: this.#state.book, clashes: open });
    return { ok: true, touched: made.touched + open.length };
  }

  /** The cells of a box, a row each, with every result worked out; null when there is no such sheet. */
  cells(name: string, box: Box): (ReadCell | null)[][] | null {
    this.settle();
    const { book } = this.#state;
    const sheet = book.sheet(name);
    if (!sheet) return null;
    const out: (ReadCell | null)[][] = [];
    for (let r = box.r1; r <= Math.min(box.r2, sheet.size.rows); r++) {
      const row = sheet.row(r);
      out.push(
        Array.from({ length: Math.min(box.c2, sheet.size.cols) - box.c1 + 1 }, (_, i): ReadCell | null => {
          const cell = row?.cell(box.c1 + i);
          if (!cell) return null;
          const result = this.resultOf(sheet.name, r, cell);
          const day = typeof result.v === 'number' && !book.date1904 && book.styles.look(cell.s).date ? isoDate(result.v) : null;
          return { t: this.shownAt(sheet.name, r, cell), v: day ?? result.v, ...(cell.f === null ? {} : { f: shownFormula(cell.f) }), stale: result.stale };
        }),
      );
    }
    return out;
  }

  /** The file as it is now, with every result worked out. */
  bytes(): Uint8Array {
    this.settle();
    return this.bytesOf(this.#state.book);
  }

  private bytesOf(book: Workbook): Uint8Array {
    this.show(book);
    let stale = false;
    const results: Results = {
      value: (sheet, r, c) => {
        const result = this.#calc?.value(sheet, r, c);
        if (!result) return undefined;
        stale ||= result.stale;
        if (book.cell(sheet, r, c)?.mark) return undefined;
        return result.v === LOOP ? { k: 'z', v: null } : { k: result.k, v: result.v };
      },
      get stale() {
        return stale;
      },
    };
    return book.toBytes(results);
  }

  /** The words of the sheets, as they show. */
  text(max: number): string {
    this.settle();
    return this.#state.book.text(max, { value: (sheet, r, c) => this.#calc?.value(sheet, r, c), stale: false });
  }

  /** The file on disk now holds this state. */
  saved(): void {
    this.#disk = this.#state;
    this.#seen = this.#count;
    this.#rev++;
  }

  /**
   * A bot's edit of the file itself: made on what is on disk, with the person's unsaved edits laid
   * over it. Gives the bytes to write; `commit` follows once they are on disk, with no other edit in
   * between.
   */
  prepare(ops: readonly SheetOp[], by: string, batch: string): { readonly ok: true; readonly bytes: Uint8Array; readonly touched: number; readonly sorted?: readonly SheetSorted[] } | Refused {
    this.#ready = null;
    this.settle();
    const unsaved = this.unsaved();
    if (!unsaved) return changedBelow('There are unsaved changes in this file. Save or discard them first.');
    const mine = unsaved.flatMap((e) => e.steps);
    for (const op of ops) {
      const near = mine.filter((s) => sameName(sheetOf(s.op), sheetOf(op)));
      const theyMoved = near.some((s) => !isContent(s.op) && s.op.op !== 'format' && s.op.op !== 'width');
      const apart = op.op === 'sort' || op.op === 'renameSheet' || op.op === 'deleteSheet';
      if ((apart && near.length > 0) || (theyMoved && (isLines(op) || near.some((s) => s.op.op === 'sort')))) return changedBelow('The person has unsaved changes on this sheet. Ask them to save or discard them first.');
    }
    const made = this.make(this.#disk.book, ops);
    if (!made.ok) return made;
    const shifts = new Map<string, LineShift[]>();
    for (const { op } of made.steps) if (isLines(op)) shifts.set(op.sheet, [...(shifts.get(op.sheet) ?? []), shiftOf(op)]);
    const n = this.#count + 1;
    const noted = this.pointedOut({ ok: true, book: made.book, steps: made.steps.every((s) => !isLines(s.op) && s.op.op !== 'sort') ? made.steps : [], clashes: [] }, n);
    const disk: State = { book: noted, clashes: [] };
    const laid = this.lay(disk, unsaved, shifts, n);
    if (!laid.ok) return laid;
    const bytes = this.bytesOf(noted);
    this.show(this.#state.book);
    const touched = cellsIn(made.steps);
    const commit = () => {
      const old = this.#entries.findIndex((e) => e.before === this.#disk);
      const past = old < 0 ? this.#entries.filter(() => !this.dirty) : this.#entries.slice(0, old);
      this.#entries = [...past, { n, by, batch, steps: made.steps, before: this.#disk, after: disk }, ...laid.entries];
      this.#count = n + laid.entries.length;
      this.#disk = disk;
      this.#redo = [];
      this.go(laid.state, null, { own: false, lines: laid.shifts });
      return touched;
    };
    this.#ready = { bytes, commit };
    return { ok: true, bytes, touched, ...sortedIn(made.steps) };
  }

  /** The bytes of `prepare` are on disk. */
  commit(): number {
    const ready = this.#ready;
    this.#ready = null;
    if (!ready) throw new Error('nothing was prepared');
    return ready.commit();
  }

  /** The unsaved edits again, one by one, on another version of the file. Their numbers follow `n`. */
  private lay(disk: State, unsaved: readonly Unsaved[], shifts: Shifts, n: number): { ok: true; state: State; entries: Entry[]; shifts: Shifts } | Refused {
    const laying = new Laying();
    const entries: Entry[] = [];
    let state = disk;
    let own = shifts;
    for (const { by, batch, steps, after: was } of unsaved) {
      const laid = layOver(state.book, steps, own, { ask: true, laying, valuesFor: (book) => this.valuesFor(book) });
      if (!laid.ok) {
        this.show(this.#state.book);
        return laid;
      }
      own = afterSteps(own, steps);
      const open = allMoved(was.clashes, own);
      const clashes = [...open.filter((x) => !laid.clashes.some((y) => sameName(y.sheet, x.sheet) && y.r === x.r && y.c === x.c)), ...laid.clashes];
      // Nothing of it is left to take back.
      if (laid.steps.length === 0 && clashes.length === state.clashes.length && clashes.every((x, i) => x.mine === state.clashes[i]?.mine)) continue;
      const number = n + entries.length + 1;
      const made = by === null ? laid.book : this.pointedOut(laid, number);
      const after: State = { book: this.restale(state.book, made, laid.steps.some((s) => isLines(s.op) || s.op.op === 'sort' || s.op.op === 'deleteSheet')), clashes };
      entries.push({ n: number, by, batch, steps: laid.steps, before: state, after });
      state = after;
    }
    return { ok: true, state, entries, shifts: own };
  }

  /** The file changed on disk by another program: its version, with the unsaved edits laid over it. */
  overlay(bytes: Uint8Array): Edited | { readonly ok: false; readonly problem: SheetProblem } {
    const opened = openWorkbook(bytes, this.name);
    if (!opened.ok) return opened;
    const unsaved = this.unsaved();
    const mine = unsaved?.flatMap((e) => e.steps) ?? [];
    if (!unsaved || mine.some((s) => !isContent(s.op) && s.op.op !== 'format' && s.op.op !== 'width')) return changedBelow('The file changed on disk, and there are unsaved row, column or sheet changes here. Save a copy, or use the new file.');
    if (mine.some((s) => !opened.book.sheet(sheetOf(s.op)))) return changedBelow('The file changed on disk, and a sheet with unsaved edits is gone from it. Save a copy, or use the new file.');
    const marked = this.#marked;
    const book = hasFormulas(opened.book) ? this.judged(this.calc(), opened.book) : opened.book;
    const disk: State = { book, clashes: [] };
    const laid = this.lay(disk, unsaved, new Map(), this.#count);
    if (!laid.ok) {
      this.#marked = marked;
      return laid;
    }
    this.#settled = true;
    this.#entries = laid.entries;
    this.#count += laid.entries.length;
    this.#disk = disk;
    this.#redo = [];
    this.#ready = null;
    this.go(laid.state, null, { own: false, lines: null });
    this.#movedAt = this.#rev;
    return { ok: true, touched: cellsIn(mine) };
  }

  /** Settles cells that two hands changed, all of them or the ones named. */
  resolve(action: 'mine' | 'theirs', cells?: readonly { readonly sheet: string; readonly at: string }[]): Edited {
    const { book, clashes } = this.#state;
    const wanted = cells?.map(({ sheet, at }) => ({ sheet, ...(parseCell(at) ?? { r: 0, c: 0 }) }));
    const picked = clashes.filter((x) => !wanted || wanted.some((w) => sameName(w.sheet, x.sheet) && w.r === x.r && w.c === x.c));
    if (picked.length === 0) return badOp('There is nothing to choose there.');
    const rest = clashes.filter((x) => !picked.includes(x));
    if (action === 'theirs') {
      this.push(null, null, [], { book, clashes: rest });
      return { ok: true, touched: picked.length };
    }
    const sheets = [...new Set(picked.map((x) => x.sheet))];
    const made = this.make(book, sheets.map((sheet): SheetOp => ({ op: 'set', sheet, cells: picked.filter((x) => x.sheet === sheet).map((x) => ({ at: cellName(x.r, x.c), v: x.mine })) })));
    if (!made.ok) return made;
    this.push(null, null, made.steps, { book: made.book, clashes: rest });
    return { ok: true, touched: picked.length };
  }

  /** Drops every unsaved edit. */
  discard(): Edited {
    const touched = cellsIn(this.unsaved()?.flatMap((e) => e.steps) ?? []);
    const from = this.#entries.findIndex((e) => e.before === this.#disk);
    this.#entries = from < 0 ? [] : this.#entries.slice(0, from);
    this.#redo = [];
    if (this.dirty) this.go(this.#disk, null, { own: true, lines: null });
    return { ok: true, touched };
  }

  dispose(): void {
    this.#calc?.dispose();
    this.#calc = null;
  }
}

const isContent = (op: SheetOp): op is Extract<SheetOp, { op: 'set' | 'append' | 'fill' }> => op.op === 'set' || op.op === 'append' || op.op === 'fill';

const withFormulas = new WeakMap<Sheet['rows'], boolean>();
const hasFormulas = (book: Workbook): boolean =>
  book.sheets.some(({ rows }) => {
    let found = withFormulas.get(rows);
    if (found === undefined) {
      found = false;
      rows.each((row) => (found ||= row.formulas));
      withFormulas.set(rows, found);
    }
    return found;
  });

function formulasIn(book: Workbook, area: Area): { sheet: string; r: number; c: number }[] {
  const sheet = book.sheet(area.sheet);
  const out: { sheet: string; r: number; c: number }[] = [];
  if (sheet) {
    for (let r = area.r1; r <= Math.min(area.r2, sheet.size.rows); r++) {
      const row = sheet.row(r);
      if (row?.formulas) for (const cell of row.cells) if (cell.f !== null && !cell.mark && cell.c >= area.c1 && cell.c <= area.c2) out.push({ sheet: sheet.name, r, c: cell.c });
    }
  }
  return out;
}

const cellsIn = (steps: readonly Step[]): number => steps.reduce((n, s) => n + s.touched.reduce((m, a) => m + (a.r2 - a.r1 + 1) * (a.c2 - a.c1 + 1), 0), 0);

/** Which rows the sorts among these steps took, of sheets that hold more than them. */
function sortedIn(steps: readonly Step[]): { sorted?: SheetSorted[] } {
  const sorted = steps.flatMap((s) => s.sorted ?? []);
  return sorted.length > 0 ? { sorted } : {};
}

const allMoved = (clashes: readonly Clash[], shifts: Shifts): Clash[] =>
  clashes.flatMap((clash) => [...shifts.values()].flat().reduce<Clash[]>((list, change) => list.flatMap((x) => moved(x, change)), [clash]));

/** One edit for each sheet whose cells differ, or null when lines or sheets moved between the two. */
function stepsBetween(before: Workbook, after: Workbook): Step[] | null {
  const changes = cellChanges(before, after);
  return (
    changes &&
    after.sheets.flatMap((sheet): Step[] => {
      const own = changes.filter((x) => x.sheet === sheet.name);
      if (own.length === 0) return [];
      const op: SheetOp = { op: 'set', sheet: sheet.name, cells: own.map((x) => ({ at: cellName(x.r, x.c), v: contentOf(x.now, 0, 0, after.nameSet) })) };
      const touched = own.map((x): Area => ({ sheet: x.sheet, r1: x.r, r2: x.r, c1: x.c, c2: x.c }));
      return [{ op, before, after, touched }];
    })
  );
}

/** How the lines of each sheet moved; null for one, or for all of them, when that cannot be said line by line. */
type Lines = ReadonlyMap<string, readonly LineShift[] | null> | null;

function linesOf(steps: readonly Step[]): Lines {
  const out = new Map<string, LineShift[] | null>();
  for (const { op } of steps) {
    if (op.op === 'sort' || op.op === 'renameSheet' || op.op === 'deleteSheet') out.set(op.sheet, null);
    else if (isLines(op) && out.get(op.sheet) !== null) out.set(op.sheet, [...(out.get(op.sheet) ?? []), shiftOf(op)]);
  }
  return out;
}

/** The moves of one sheet as the window hears them. */
function told(lines: Lines, sheet: string): SheetLine[] | null {
  const own = [...(lines ?? [])].filter(([name]) => sameName(name, sheet)).map(([, list]) => list);
  if (own.length === 0 || own.some((list) => list === null)) return null;
  const all = own.flatMap((list) => list ?? []).map((line): SheetLine => (line.kind === 'move' ? { op: 'move', axis: line.axis, from: line.from, count: line.count, to: line.to } : { op: line.kind, axis: line.axis, at: line.at, count: line.count }));
  return all.length > SHEET_MOVE_LINES_MAX ? null : all;
}

/** Where lines go when these steps are taken back, or null when that cannot be said line by line. */
function goneBack(steps: readonly Step[]): Shifts | null {
  if (steps.some((s) => s.op.op === 'sort' || s.op.op === 'renameSheet' || s.op.op === 'deleteSheet' || s.op.op === 'addSheet')) return null;
  const out = new Map<string, LineShift[]>();
  for (const { op } of [...steps].reverse()) if (isLines(op)) out.set(op.sheet, [...(out.get(op.sheet) ?? []), inverse(shiftOf(op))]);
  return out;
}

/** The same shifts for what comes after `steps`: a sheet that got another name keeps its own. */
function afterSteps(shifts: Shifts, steps: readonly Step[]): Shifts {
  let out = shifts;
  for (const { op } of steps) if (op.op === 'renameSheet') out = new Map([...out].map(([name, list]) => [sameName(name, op.sheet) ? op.name : name, list]));
  return out;
}

/** What to put in the edit field when it is not what the cell shows. */
function editText(cell: Cell, result: CellResult, date: boolean, csv: boolean): string | null {
  const { v } = result;
  if (csv || v === null || typeof v === 'boolean' || cell.f !== null) return null;
  return typeof v === 'number' ? ((date ? isoDate(v) : null) ?? String(v)) : v;
}
