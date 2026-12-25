import { type InitOutput, initSync, Model } from '@ironcalc/wasm';
import { type Area, sameName } from './address.js';
import { type CalcFormula, type CalcValue, FormulaReader, type SheetCalc, UNREADABLE } from './calc-text.js';
import type { Cell, CellKind, CellValue, Row } from './grid.js';
import { leaning, placeKey, type Pointing } from './leaning.js';
import type { Sheet } from './sheet.js';
import type { CellResult, Workbook } from './workbook.js';

const EXACT = '0.00000000000000E+00';
const EXACT_TEXT = /^(-?\d\.\d{14})E([+-])(\d+)$/;
const NUMBER = 1;
const TEXT = 2;
const BOOLEAN = 4;
const ERROR = 16;

/** What the calculator takes for a cell, and the most to ask for at once. */
const CELL_BYTES = 800;
const ROOM_MAX = 512 * 1024 * 1024;

let started: InitOutput | null = null;

/**
 * Has the calculator's memory grow once for so many cells. Left alone it grows in hundreds of small
 * steps, and at each of them Node may look through everything it holds, which takes minutes for a
 * large book.
 */
function makeRoom(cells: number): void {
  const bytes = Math.min(cells * CELL_BYTES, ROOM_MAX);
  if (started && bytes > 0) started.__wbindgen_free(started.__wbindgen_malloc(bytes, 1), bytes, 1);
}

/** A number without an exponent, which the calculator would read as a format too. */
function plain(n: number): string {
  const text = String(n);
  const m = /^(-?)(\d)(?:\.(\d+))?e([+-]\d+)$/.exec(text);
  if (!m) return text;
  const digits = `${m[2] ?? ''}${m[3] ?? ''}`;
  const point = 1 + Number(m[4]);
  return `${m[1] ?? ''}${point > 0 ? digits.padEnd(point, '0') : `0.${'0'.repeat(-point)}${digits}`}`;
}

/** What a cell is to the calculator when it is not a formula. */
function input(k: CellKind, v: CellValue): string {
  if (typeof v === 'number') return plain(v);
  if (typeof v === 'boolean') return v ? 'TRUE' : 'FALSE';
  if (v === null || k === 'z') return '';
  if (k === 'e') return /^#[A-Z0-9/]+[!?A]?$/.test(v) ? v : '#N/A';
  return `'${v}`;
}

const near = (a: number, b: number): boolean => Math.abs(a - b) <= Math.max(1e-12, Math.abs(b) * 1e-9);
const same = (a: CellResult, b: CellResult): boolean => (typeof a.v === 'number' && typeof b.v === 'number' ? near(a.v, b.v) : a.k === b.k && a.v === b.v);

/** One model of the calculator, with a sheet for each sheet of a book. */
class Engine {
  readonly #model = new Model('book', 'en', 'UTC', 'en');
  readonly #sheets = new Map<string, number>();
  readonly #restyled = new Set<string>();

  constructor(names: readonly string[], cols: number) {
    this.#model.pauseEvaluation();
    for (const [i, name] of names.entries()) {
      if (i > 0) this.#model.newSheet();
      this.#model.renameSheet(i, name);
      // Read this way a number keeps its first fifteen digits, whatever its own format.
      this.#model.updateRangeStyle({ sheet: i, row: 1, column: 1, width: Math.max(1, cols), height: 1_048_576 }, 'num_fmt', EXACT);
      this.#sheets.set(name.toLowerCase(), i);
    }
  }

  private index(sheet: string): number {
    return this.#sheets.get(sheet.toLowerCase()) ?? 0;
  }

  put(sheet: string, r: number, c: number, text: string): void {
    this.#model.setUserInput(this.index(sheet), r, c, text);
  }

  /** A formula that gives one value even when it works on whole ranges. */
  putArray(sheet: string, r: number, c: number, formula: string): void {
    this.#model.setUserArrayFormula(this.index(sheet), r, c, 1, 1, formula);
  }

  /** Works everything out, and takes no work until the next time. */
  run(): void {
    this.#model.resumeEvaluation();
    this.#model.evaluate();
    // The model keeps a list of changes for other windows, which nobody here reads.
    this.#model.flushSendQueue();
    this.#model.pauseEvaluation();
  }

  /** Whether the formula there gave more values than its own cell holds. */
  spills(sheet: string, r: number, c: number): boolean {
    const structure: unknown = this.#model.getCellArrayStructure(this.index(sheet), r, c);
    const anchor = typeof structure === 'object' && structure !== null && 'DynamicAnchor' in structure ? structure.DynamicAnchor : null;
    return Array.isArray(anchor) && anchor.some((size) => size !== 1);
  }

  read(sheet: string, r: number, c: number): CellResult {
    const at = this.index(sheet);
    const text = this.#model.getFormattedCellValue(at, r, c);
    switch (this.#model.getCellType(at, r, c)) {
      case NUMBER:
        return text === '' ? { k: 'z', v: null } : { k: 'n', v: this.number(at, r, c, text) };
      case TEXT:
        return { k: 's', v: text };
      case BOOLEAN:
        return { k: 'b', v: text === 'TRUE' };
      case ERROR:
        return { k: 'e', v: text };
      default:
        return { k: 'e', v: '#VALUE!' };
    }
  }

  private number(at: number, r: number, c: number, text: string): number {
    let m = EXACT_TEXT.exec(text);
    const key = `${String(at)} ${String(r)} ${String(c)}`;
    if (!m && !this.#restyled.has(key)) {
      // Dates and money bring a format of their own.
      this.#restyled.add(key);
      this.#model.updateRangeStyle({ sheet: at, row: r, column: c, width: 1, height: 1 }, 'num_fmt', EXACT);
      m = EXACT_TEXT.exec(this.#model.getFormattedCellValue(at, r, c));
    }
    // An exponent of three digits comes with a stray `10` in front of it.
    return m ? Number(`${m[1] ?? ''}E${m[2] ?? ''}${(m[3] ?? '').slice(-3)}`) : Number(text);
  }

  free(): void {
    this.#model.free();
  }
}

/** Which cells of a sheet formulas point at, by column. */
class Reach {
  readonly #columns = new Map<number, Int32Array>();
  readonly #seen = new Set<string>();
  #ready = false;

  constructor(private readonly size: { readonly rows: number; readonly cols: number }) {}

  add(area: Area): void {
    const r2 = Math.min(area.r2, this.size.rows);
    const c2 = Math.min(area.c2, this.size.cols);
    if (area.r1 > r2 || area.c1 > c2) return;
    if (area.r1 !== area.r2) {
      const key = `${String(area.r1)} ${String(area.c1)} ${String(r2)} ${String(c2)}`;
      if (this.#seen.has(key)) return;
      this.#seen.add(key);
    }
    for (let c = area.c1; c <= c2; c++) {
      let column = this.#columns.get(c);
      if (!column) this.#columns.set(c, (column = new Int32Array(this.size.rows + 2)));
      column[area.r1] = (column[area.r1] ?? 0) + 1;
      column[r2 + 1] = (column[r2 + 1] ?? 0) - 1;
    }
  }

  has(r: number, c: number): boolean {
    if (!this.#ready) {
      for (const column of this.#columns.values()) for (let i = 1; i < column.length; i++) column[i] = (column[i] ?? 0) + (column[i - 1] ?? 0);
      this.#ready = true;
    }
    return (this.#columns.get(c)?.[r] ?? 0) > 0;
  }
}

interface Entry {
  readonly sheet: Sheet;
  readonly r: number;
  readonly cell: Cell;
  readonly formula: CalcFormula;
}

/** The formulas of a book that it works out itself. */
function formulasOf(book: Workbook): Entry[] {
  const reader = new FormulaReader(book);
  const out: Entry[] = [];
  for (const sheet of book.sheets) {
    sheet.rows.each((row, r) => {
      if (!row.formulas) return;
      for (const cell of row.cells) if (cell.f !== null && !cell.mark) out.push({ sheet, r, cell, formula: reader.read(cell.f, sheet.name, r, cell.c) });
    });
  }
  return out;
}

/** Gives the engine the cells without a formula that some formula points at. */
function feed(engine: Engine, book: Workbook, entries: readonly Entry[], formulasToo: boolean): Map<string, Reach | null> {
  const all = entries.some((e) => e.formula.roams);
  const reaches = new Map<string, Reach | null>(book.sheets.map((s) => [s.name, all ? null : new Reach(s.size)]));
  for (const { formula } of entries) for (const area of formula.areas) reaches.get(area.sheet)?.add(area);
  const given = (visit: (sheet: string, r: number, cell: Cell) => void): void => {
    for (const sheet of book.sheets) {
      const reach = reaches.get(sheet.name);
      sheet.rows.each((row, r) => {
        for (const cell of row.cells) if (cell.k !== 'z' && (cell.f === null || cell.mark || formulasToo) && reach?.has(r, cell.c) !== false) visit(sheet.name, r, cell);
      });
    }
  };
  let count = entries.length;
  given(() => count++);
  makeRoom(count);
  given((sheet, r, cell) => engine.put(sheet, r, cell.c, input(cell.k, cell.v)));
  return reaches;
}

const columnsOf = (book: Workbook): number => Math.max(1, ...book.sheets.map((s) => s.size.cols)) + 1;
const areaOf = ({ sheet, r, cell }: Entry): Area => ({ sheet: sheet.name, r1: r, r2: r, c1: cell.c, c2: cell.c });

/** Whether the file's saved results are results, not the zeros some programs write in their place. */
const trusted = (book: Workbook): boolean => !book.unsettled;

/** Formulas by IronCalc. It only calculates: files are read and written elsewhere. */
export class IronCalc implements SheetCalc {
  #engine: Engine | null = null;
  #book: Workbook | null = null;
  #reaches = new Map<string, Reach | null>();
  #tables = false;
  #unknown = new Set<string>();
  #cache = new Map<string, CalcValue>();
  /** What each formula worked out here points at. */
  #pointing = new Map<string, Pointing>();
  /** The formulas that use a result which only Excel can bring up to date; null when not looked for yet. */
  #leaning: Set<string> | null = null;
  /** Our result to the file's own number, where the two differ by a hair. */
  readonly #hairs = new Map<number, number>();

  /** `wasm` holds the bytes of the package's `wasm_bg.wasm`; the first call of a process uses them. */
  constructor(wasm: Uint8Array) {
    started ??= initSync({ module: wasm as Uint8Array<ArrayBuffer> });
  }

  check(book: Workbook): Area[] {
    const kept: Area[] = book.sheets.flatMap((s) => s.spills.map((box) => ({ sheet: s.name, ...box })));
    const inSpill = new Set(book.sheets.flatMap((s) => s.spills.map((box) => `${s.name} ${String(box.r1)} ${String(box.c1)}`)));
    const entries = formulasOf(book).filter((e) => !inSpill.has(`${e.sheet.name} ${String(e.r)} ${String(e.cell.c)}`));
    const saved = (e: Entry) => e.cell.k !== 'z';
    for (const e of entries) if (e.formula.text === null && saved(e)) kept.push(areaOf(e));
    // Each formula is judged by itself: it gets the results the file has for the cells it points at.
    const judged = trusted(book) ? entries.filter((e) => e.formula.text !== null && saved(e) && !e.formula.roams) : [];
    if (judged.length > 0) {
      const reader = new FormulaReader(book);
      const shadows = new Map<string, string>();
      const names = book.sheets.map((s) => s.name);
      for (const [i, name] of names.entries()) {
        let shadow = `check ${String(i)}`;
        while (names.some((n) => sameName(n, shadow))) shadow += '_';
        shadows.set(name, shadow);
      }
      const engine = new Engine([...names, ...shadows.values()], columnsOf(book));
      feed(engine, book, judged, true);
      const shadow = (e: Entry) => shadows.get(e.sheet.name) ?? '';
      for (const e of judged) place(engine, shadow(e), e.r, e.cell, reader.read(e.cell.f ?? '', e.sheet.name, e.r, e.cell.c, true));
      engine.run();
      for (const e of judged) {
        const ours = engine.read(shadow(e), e.r, e.cell.c);
        const agrees = e.formula.restless ? ours.k !== 'e' : same(ours, e.cell);
        if (agrees && typeof ours.v === 'number' && typeof e.cell.v === 'number' && ours.v !== e.cell.v) this.#hairs.set(ours.v, e.cell.v);
        if (!agrees || (e.formula.wide && e.cell.spill === null && engine.spills(shadow(e), e.r, e.cell.c))) kept.push(areaOf(e));
      }
      engine.free();
    }
    // The rest can only be judged in place, with everything else worked out.
    const rest = entries.filter((e) => e.formula.text !== null && saved(e) && (e.formula.roams || !trusted(book)));
    if (rest.length === 0) return kept;
    const done = new Set(kept.map((a) => `${a.sheet} ${String(a.r1)} ${String(a.c1)}`));
    this.load(book, (e) => done.has(`${e.sheet.name} ${String(e.r)} ${String(e.cell.c)}`));
    for (const e of rest) {
      const ours = this.value(e.sheet.name, e.r, e.cell.c);
      const unread = ours?.k === 'e' && (ours.v === UNREADABLE || (ours.v === '#NAME?' && e.cell.v !== '#NAME?'));
      if (unread || (trusted(book) && ours && !e.formula.restless && !same(ours, e.cell))) kept.push(areaOf(e));
    }
    this.dispose();
    return kept;
  }

  use(book: Workbook): void {
    const before = this.#book;
    const moved = !before || before.sheets.length !== book.sheets.length || before.names.length !== book.names.length || before.sheets.some((s, i) => s.name !== book.sheets[i]?.name || s.layout !== book.sheets[i]?.layout);
    if (moved || (this.#tables && before.parts !== book.parts)) this.load(book);
    else if (before !== book) this.follow(before, book);
  }

  private load(book: Workbook, constant: (entry: Entry) => boolean = () => false): void {
    this.dispose();
    const entries = formulasOf(book);
    const engine = new Engine(book.sheets.map((s) => s.name), columnsOf(book));
    this.#reaches = feed(engine, book, entries, false);
    this.#tables = entries.some((e) => e.formula.tables);
    this.#engine = engine;
    this.#book = book;
    const wide: Entry[] = [];
    for (const e of entries) {
      if (constant(e)) engine.put(e.sheet.name, e.r, e.cell.c, input(e.cell.k, e.cell.v));
      else if (this.formula(e.sheet.name, e.r, e.cell, e.formula) && e.formula.wide) wide.push(e);
    }
    engine.run();
    this.hold(wide.map((e) => ({ sheet: e.sheet.name, r: e.r, cell: e.cell, formula: e.formula })));
  }

  /** Gives the engine a formula; false when it has no way to read it. */
  private formula(sheet: string, r: number, cell: Cell, formula: CalcFormula): boolean {
    const key = placeKey(sheet, r, cell.c);
    this.#pointing.set(key, { sheet, r, c: cell.c, areas: formula.areas, roams: formula.roams });
    if (formula.text === null) {
      this.#unknown.add(key);
      this.#engine?.put(sheet, r, cell.c, input(cell.k, cell.v));
      return false;
    }
    this.#unknown.delete(key);
    if (this.#engine) place(this.#engine, sheet, r, cell, formula);
    return true;
  }

  /** Keeps formulas that gave a whole range to the one cell they are in. */
  private hold(wide: readonly { sheet: string; r: number; cell: Cell; formula: CalcFormula }[]): void {
    const engine = this.#engine;
    if (!engine) return;
    const over = wide.filter((e) => e.cell.spill === null && (engine.spills(e.sheet, e.r, e.cell.c) || engine.read(e.sheet, e.r, e.cell.c).v === '#SPILL!'));
    if (over.length === 0) return;
    for (const e of over) engine.putArray(e.sheet, e.r, e.cell.c, `=${e.formula.text ?? ''}`);
    engine.run();
  }

  private follow(before: Workbook, book: Workbook): void {
    const engine = this.#engine;
    if (!engine) return;
    const reader = new FormulaReader(book);
    const wide: { sheet: string; r: number; cell: Cell; formula: CalcFormula }[] = [];
    let changed = false;
    this.#book = book;
    this.#leaning = null;
    this.#cache.clear();
    for (const [i, sheet] of book.sheets.entries()) {
      const old = before.sheets[i];
      if (!old || old.rows === sheet.rows) continue;
      sheet.rows.differing(old.rows, (r, row, was) => {
        for (const [c, cell, past] of cellPairs(row, was)) {
          if (cell === past || (cell && past && cell.k === past.k && cell.v === past.v && cell.f === past.f && !cell.mark === !past.mark)) continue;
          changed = true;
          if (!cell || cell.f === null || cell.mark) {
            this.#unknown.delete(placeKey(sheet.name, r, c));
            this.#pointing.delete(placeKey(sheet.name, r, c));
            engine.put(sheet.name, r, c, cell ? input(cell.k, cell.v) : '');
            continue;
          }
          const formula = reader.read(cell.f, sheet.name, r, c);
          this.reach(formula);
          this.#tables ||= formula.tables;
          if (this.formula(sheet.name, r, cell, formula) && formula.wide) wide.push({ sheet: sheet.name, r, cell, formula });
        }
      });
    }
    if (!changed) return;
    engine.run();
    this.hold(wide);
  }

  /** Gives the engine what a new formula points at and no other one did. */
  private reach(formula: CalcFormula): void {
    const book = this.#book;
    if (!book) return;
    const areas = formula.roams ? book.sheets.map((s): Area => ({ sheet: s.name, r1: 1, c1: 1, r2: s.size.rows, c2: s.size.cols })) : formula.areas;
    for (const area of areas) {
      const sheet = book.sheet(area.sheet);
      const reach = this.#reaches.get(area.sheet);
      if (!sheet || !reach) continue;
      for (let r = area.r1; r <= Math.min(area.r2, sheet.size.rows); r++) {
        for (const cell of sheet.row(r)?.cells ?? []) {
          if (cell.c < area.c1 || cell.c > area.c2 || cell.k === 'z' || (cell.f !== null && !cell.mark) || reach.has(r, cell.c)) continue;
          this.#engine?.put(area.sheet, r, cell.c, input(cell.k, cell.v));
        }
      }
    }
  }

  /** The formulas whose results rest on one that is out of date. */
  private outOfDate(book: Workbook): Set<string> {
    const stale: { sheet: string; r: number; c: number }[] = [...this.#unknown].flatMap((key) => this.#pointing.get(key) ?? []);
    for (const sheet of book.sheets) {
      sheet.rows.each((row, r) => {
        if (row.stale) for (const cell of row.cells) if (cell.mark === 'stale') stale.push({ sheet: sheet.name, r, c: cell.c });
      });
    }
    return leaning(this.#pointing.values(), stale, (name) => book.sheet(name)?.size ?? { rows: 0, cols: 0 });
  }

  value(sheet: string, r: number, c: number): CalcValue | undefined {
    const key = placeKey(sheet, r, c);
    const known = this.#cache.get(key);
    if (known) return known;
    const book = this.#book;
    const cell = book?.cell(sheet, r, c);
    if (!book || !cell || !this.#engine || (cell.f === null && !cell.mark)) return undefined;
    let value: CalcValue;
    if (cell.mark) value = { k: cell.k, v: cell.v, stale: cell.mark === 'stale' };
    else if (this.#unknown.has(key)) value = { k: 'z', v: null, stale: true };
    else {
      const ours = this.#engine.read(sheet, r, c);
      // The file's own number has more digits than the ones read back from the calculator.
      const close = typeof ours.v === 'number' && typeof cell.v === 'number' && (Math.abs(ours.v - cell.v) <= Math.abs(cell.v) * 1e-14 || this.#hairs.get(ours.v) === cell.v);
      const stale = (this.#leaning ??= this.outOfDate(book)).has(key);
      value = close ? { k: 'n', v: cell.v, stale } : { ...ours, stale };
    }
    this.#cache.set(key, value);
    return value;
  }

  dispose(): void {
    this.#engine?.free();
    this.#engine = null;
    this.#book = null;
    this.#reaches = new Map();
    this.#unknown = new Set();
    this.#cache = new Map();
    this.#pointing = new Map();
    this.#leaning = null;
    this.#tables = false;
  }
}

function place(engine: Engine, sheet: string, r: number, cell: Cell, formula: CalcFormula): void {
  const text = `=${formula.text ?? ''}`;
  if (cell.spill !== null) engine.putArray(sheet, r, cell.c, text);
  else engine.put(sheet, r, cell.c, text);
}

/** The cells of two rows side by side, by column. */
function cellPairs(a: Row | undefined, b: Row | undefined): [number, Cell | undefined, Cell | undefined][] {
  const columns = new Map<number, [Cell | undefined, Cell | undefined]>();
  for (const cell of a?.cells ?? []) columns.set(cell.c, [cell, undefined]);
  for (const cell of b?.cells ?? []) columns.set(cell.c, [columns.get(cell.c)?.[0], cell]);
  return [...columns].map(([c, [x, y]]) => [c, x, y]);
}
