import { type Area, type Box, cellName, inBox, sameName } from './address.js';
import { functionName, needsArray } from './formula-text.js';
import { boxOf, type FormulaToken, quoteSheet, readFormula, translateFormula } from './refs.js';
import { tableNamed, tablesOf } from './tables.js';
import type { CellResult, Workbook } from './workbook.js';

/** A result, and whether only Excel can bring it up to date. */
export interface CalcValue extends CellResult {
  readonly stale: boolean;
}

/** Works out the formulas of one book. A marked cell is taken as the value it has. */
export interface SheetCalc {
  /** The formula cells whose result differs from the one the file came with, or that only Excel knows. */
  check(book: Workbook): Area[];
  /** Goes to this state of the book: what changed since the last one, or all of it when lines moved. */
  use(book: Workbook): void;
  /** Undefined for a cell without a formula. */
  value(sheet: string, r: number, c: number): CalcValue | undefined;
  dispose(): void;
}

/** What a loop of formulas shows, as the calculator writes it. */
export const LOOP = '#CIRC!';
/** What the calculator says about a formula it cannot read. */
export const UNREADABLE = '#ERROR!';

/** A formula in the form the calculator reads: names and table columns written out as cells. */
export interface CalcFormula {
  /** Null when it uses something only Excel can follow, such as another file. */
  readonly text: string | null;
  /** The cells it points at. */
  readonly areas: readonly Area[];
  /** Its cells are not all in `areas`: it finds them while it is worked out, with INDIRECT or OFFSET. */
  readonly roams: boolean;
  /** It gives another result each time, or each day. */
  readonly restless: boolean;
  /** It points at a table by name, so it reaches further when the table grows. */
  readonly tables: boolean;
  /** It may give back more than one value. */
  readonly wide: boolean;
}

const ROAMS = new Set(['INDIRECT', 'OFFSET']);
const RESTLESS = new Set(['NOW', 'TODAY', 'RAND', 'RANDBETWEEN', 'RANDARRAY', 'CELL', 'INFO']);
const DEPTH = 8;

/** Excel's functions that the calculator does not have. */
const EXCEL_ONLY = new Set(
  (
    'AGGREGATE BAHTTEXT CALL CUBEKPIMEMBER CUBEMEMBER CUBEMEMBERPROPERTY CUBERANKEDMEMBER CUBESET CUBESETCOUNT CUBEVALUE DATESTRING DBCS DETECTLANGUAGE EUROCONVERT FIELDVALUE FILTERXML ' +
    'GETPIVOTDATA GROUPBY IMAGE JIS NUMBERSTRING PHONETIC PIVOTBY PY REGISTER.ID RTD SINGLE STOCKHISTORY TRANSLATE USDOLLAR WEBSERVICE'
  ).split(' '),
);

export class FormulaReader {
  readonly #names: ReadonlySet<string>;

  constructor(private readonly book: Workbook) {
    this.#names = book.nameSet;
  }

  /** `everywhere` writes a sheet in front of every reference, so that the text reads the same on any sheet. */
  read(formula: string, sheet: string, r: number, c: number, everywhere = false): CalcFormula {
    const out = { text: '', areas: [] as Area[], roams: false, restless: false, tables: false, wide: false, known: true };
    this.walk(readFormula(formula, this.#names), sheet, r, c, everywhere, 0, out);
    const { known, ...rest } = out;
    rest.wide ||= rest.roams || rest.areas.some((area) => area.r1 !== area.r2 || area.c1 !== area.c2);
    return { ...rest, text: known ? out.text : null };
  }

  private walk(tokens: readonly FormulaToken[], sheet: string, r: number, c: number, everywhere: boolean, depth: number, out: { text: string; areas: Area[]; roams: boolean; restless: boolean; tables: boolean; wide: boolean; known: boolean }): void {
    if (depth > DEPTH) {
      out.known = false;
      out.roams = true;
      return;
    }
    if (needsArray(tokens)) out.wide = true;
    for (const t of tokens) {
      if (t.t === 'function') {
        const name = functionName(t.text);
        out.roams ||= ROAMS.has(name);
        out.restless ||= RESTLESS.has(name);
        if (EXCEL_ONLY.has(name)) out.known = false;
        out.text += t.text;
      } else if (t.t === 'ref') {
        if (t.external || t.toSheet !== null) {
          out.known = false;
          out.roams ||= !t.external;
          continue;
        }
        const on = this.book.sheet(t.sheet ?? sheet)?.name;
        if (on !== undefined) out.areas.push({ sheet: on, ...boxOf(t) });
        out.text += t.sheet === null && everywhere ? `${quoteSheet(sheet)}!${t.text}` : t.text;
      } else if (t.t === 'table') {
        out.tables = true;
        const area = this.columns(t.text, sheet, r, c);
        if (area) {
          out.areas.push(area);
          out.text += areaText(area);
          // Left as it is, a table or column that is not there makes the formula unreadable.
        } else out.text += t.text;
      } else if (t.t === 'name') this.name(t.text, sheet, r, c, everywhere, depth, out);
      else out.text += t.t === 'error' ? t.text.replace(/^.*!(?=#)/s, '') : t.text;
    }
  }

  private name(text: string, sheet: string, r: number, c: number, everywhere: boolean, depth: number, out: Parameters<FormulaReader['walk']>[6]): void {
    const [, own, name = text] = /^(.*)!([^!]*)$/s.exec(text) ?? [];
    const place = own === undefined ? sheet : own.replace(/^'(.*)'$/s, '$1').replaceAll("''", "'");
    const found = this.book.names.filter((n) => sameName(n.name, name));
    const defined = found.find((n) => n.sheet !== null && sameName(n.sheet, place)) ?? found.find((n) => n.sheet === null);
    if (defined) {
      // A name's own references count from A1.
      const formula = translateFormula(defined.formula, r - 1, c - 1, this.#names);
      out.text += '(';
      this.walk(readFormula(formula, this.#names), place, r, c, everywhere, depth + 1, out);
      out.text += ')';
      return;
    }
    const table = tableNamed(this.book.parts, this.book.sheets, name);
    if (!table) {
      out.text += text;
      return;
    }
    out.tables = true;
    const area = this.columns(`${name}[]`, sheet, r, c);
    if (area) out.areas.push(area);
    out.text += area ? areaText(area) : text;
  }

  /** The cells of `Sales[Price]`, `Sales[[#This Row],[Price]]` and their kin, or null when there are none. */
  private columns(text: string, sheet: string, r: number, c: number): Area | null {
    const open = text.indexOf('[');
    const name = text.slice(0, open);
    const here = this.book.sheet(sheet);
    const found = name ? tableNamed(this.book.parts, this.book.sheets, name) : here && within(tablesOf(this.book.parts, here.part), sheet, r, c);
    if (!found) return null;
    const { table } = found;
    const { box } = table;
    let zone: Box = { ...box, r1: box.r1 + (table.header ? 1 : 0), r2: box.r2 - (table.totals ? 1 : 0) };
    const picked: number[] = [];
    for (const item of items(text.slice(open + 1, -1))) {
      const special = item.toLowerCase();
      if (special === '#all') zone = box;
      else if (special === '#headers') zone = { ...box, r2: box.r1 };
      else if (special === '#totals') zone = { ...box, r1: box.r2 };
      else if (special === '#this row' || special === '@') zone = { ...box, r1: r, r2: r };
      else if (special !== '#data' && special !== '') {
        const at = table.columns.findIndex((column) => sameName(column, item.replace(/'(.)/gs, '$1')));
        if (at < 0) return null;
        picked.push(box.c1 + at);
      }
    }
    if (zone.r1 > zone.r2 || zone.r1 < box.r1 || zone.r2 > box.r2) return null;
    return { sheet: found.sheet, ...zone, c1: picked.length > 0 ? Math.min(...picked) : box.c1, c2: picked.length > 0 ? Math.max(...picked) : box.c2 };
  }
}

const within = (tables: ReturnType<typeof tablesOf>, sheet: string, r: number, c: number): { table: (typeof tables)[number]; sheet: string } | null => {
  const table = tables.find((t) => inBox(t.box, r, c));
  return table ? { table, sheet } : null;
};

/** What stands in the brackets: each `[...]` of a list, or the one word there is. */
function items(body: string): string[] {
  const row = body.startsWith('@');
  const rest = row ? body.slice(1) : body;
  if (!/^\s*\[/.test(rest)) return row ? ['@', rest] : [rest];
  const out = row ? ['@'] : [];
  for (const m of rest.matchAll(/\[((?:'.|[^\]'])*)\]/gs)) out.push(m[1] ?? '');
  return out;
}

const areaText = (area: Area): string => {
  const at = (r: number, c: number) => cellName(r, c).replace(/^([A-Z]+)(\d+)$/, '$$$1$$$2');
  return `${quoteSheet(area.sheet)}!${at(area.r1, area.c1)}${area.r1 === area.r2 && area.c1 === area.c2 ? '' : `:${at(area.r2, area.c2)}`}`;
};
