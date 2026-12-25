import { SHEET_COL_MAX, SHEET_ROW_MAX } from '@majarra/shared';
import { type Box, boxesMeet, colName, colNumber, parseCell, sameName } from './address.js';

/**
 * Reads a formula as the file holds it, piece by piece, so that only its references change when
 * rows, columns or sheets do. Everything that is not a reference keeps its exact text.
 */

/** A corner: `$` marks the parts that stay when a formula is copied. */
interface Corner {
  readonly n: number;
  readonly fixed: boolean;
}

export type FormulaToken =
  | { readonly t: 'text' | 'string' | 'number' | 'error' | 'function' | 'name' | 'table'; readonly text: string }
  | {
      readonly t: 'ref';
      readonly text: string;
      /** `'My sheet'!` with its mark, or ''. */
      readonly prefix: string;
      /** The sheet it names, null for the formula's own. */
      readonly sheet: string | null;
      /** The second sheet of `Jan:Mar!A1`. */
      readonly toSheet: string | null;
      /** Another workbook's cells. */
      readonly external: boolean;
      /** Which corners are written: rows are null for `A:C`, columns are null for `2:5`. */
      readonly rows: readonly [Corner, Corner] | null;
      readonly cols: readonly [Corner, Corner] | null;
      /** One cell, not a range. */
      readonly single: boolean;
    };

export type RefToken = Extract<FormulaToken, { t: 'ref' }>;

const STRING = /"(?:[^"]|"")*"/y;
const QUOTED_SHEET = /'((?:[^']|'')+)'!/y;
const PLAIN_SHEET = /((?:\[[^[\]]*\])?[\p{L}_\\][\p{L}\p{N}_.\\]*(?::[\p{L}_\\][\p{L}\p{N}_.\\]*)?|\[[^[\]]*\])!/uy;
const ERROR = /#(?:REF!|DIV\/0!|VALUE!|NAME\?|NULL!|NUM!|N\/A|SPILL!|CALC!|GETTING_DATA|FIELD!|BLOCKED!|CONNECT!|UNKNOWN!)/iy;
const CELLS = /(\$?)([A-Za-z]{1,3})(\$?)([1-9]\d{0,6})(?::(\$?)([A-Za-z]{1,3})(\$?)([1-9]\d{0,6}))?(?![\p{L}\p{N}_.\\?([!])/uy;
const COLS = /(\$?)([A-Za-z]{1,3}):(\$?)([A-Za-z]{1,3})(?![\p{L}\p{N}_.\\?([!$])/uy;
const ROWS = /(\$?)([1-9]\d{0,6}):(\$?)([1-9]\d{0,6})(?![\p{L}\p{N}_.])/uy;
const NUMBER = /(?:\d+\.?\d*|\.\d+)(?:[Ee][+-]?\d+)?/y;
const WORD = /[\p{L}_\\][\p{L}\p{N}_.\\?]*/uy;

function at(re: RegExp, text: string, i: number): RegExpExecArray | null {
  re.lastIndex = i;
  return re.exec(text);
}

/** The end of a `[...]` group that starts at `i`, where `'` escapes the next character, or -1. */
function bracketEnd(text: string, i: number): number {
  let depth = 0;
  for (let k = i; k < text.length; k++) {
    const ch = text[k];
    if (ch === "'") k++;
    else if (ch === '[') depth++;
    else if (ch === ']' && --depth === 0) return k + 1;
  }
  return -1;
}

const NO_NAMES: ReadonlySet<string> = new Set();

/**
 * The pieces of a formula; joined, their texts give the formula back. `names` holds the workbook's
 * defined names in lower case: one that looks like a cell (`TAX2025`) is then read as the name.
 */
export function readFormula(formula: string, names: ReadonlySet<string> = NO_NAMES): FormulaToken[] {
  const out: FormulaToken[] = [];
  let rest = '';
  const flush = () => {
    if (rest) out.push({ t: 'text', text: rest });
    rest = '';
  };
  const push = (token: FormulaToken) => {
    flush();
    out.push(token);
    i += token.text.length;
  };
  let i = 0;
  const reference = (prefix: string, sheet: string | null, toSheet: string | null, external: boolean): FormulaToken | null => {
    const from = i + prefix.length;
    const corner = (fixed: string | undefined, n: number): Corner => ({ n, fixed: fixed === '$' });
    const cells = at(CELLS, formula, from);
    if (cells) {
      const single = cells[6] === undefined;
      const c1 = corner(cells[1], colNumber(cells[2] ?? ''));
      const r1 = corner(cells[3], Number(cells[4]));
      const c2 = single ? c1 : corner(cells[5], colNumber(cells[6] ?? ''));
      const r2 = single ? r1 : corner(cells[7], Number(cells[8]));
      if (Math.max(c1.n, c2.n) > SHEET_COL_MAX || Math.max(r1.n, r2.n) > SHEET_ROW_MAX) return null;
      if (single && !prefix && names.has(cells[0].toLowerCase())) return null;
      return { t: 'ref', text: prefix + cells[0], prefix, sheet, toSheet, external, rows: [r1, r2], cols: [c1, c2], single };
    }
    const cols = at(COLS, formula, from);
    if (cols) {
      const pair = [corner(cols[1], colNumber(cols[2] ?? '')), corner(cols[3], colNumber(cols[4] ?? ''))] as const;
      if (Math.max(pair[0].n, pair[1].n) > SHEET_COL_MAX) return null;
      return { t: 'ref', text: prefix + cols[0], prefix, sheet, toSheet, external, rows: null, cols: pair, single: false };
    }
    const rows = at(ROWS, formula, from);
    if (rows) {
      const pair = [corner(rows[1], Number(rows[2])), corner(rows[3], Number(rows[4]))] as const;
      if (Math.max(pair[0].n, pair[1].n) > SHEET_ROW_MAX) return null;
      return { t: 'ref', text: prefix + rows[0], prefix, sheet, toSheet, external, rows: pair, cols: null, single: false };
    }
    return null;
  };
  while (i < formula.length) {
    const ch = formula[i] ?? '';
    if (ch === '"') {
      const m = at(STRING, formula, i);
      push({ t: 'string', text: m ? m[0] : formula.slice(i) });
      continue;
    }
    const sheet = ch === "'" ? at(QUOTED_SHEET, formula, i) : at(PLAIN_SHEET, formula, i);
    if (sheet) {
      const named = (sheet[1] ?? '').replaceAll("''", "'");
      const book = /^(.*\[[^\]]*\])(.*)$/s.exec(named);
      const [first = '', second] = (book ? (book[2] ?? '') : named).split(':');
      const token = reference(sheet[0], first, second ?? null, book !== null);
      if (token) push(token);
      else {
        // `Sheet1!Rate` or `Sheet1!#REF!`: the sheet's own name for something, or a lost cell.
        const word = at(ERROR, formula, i + sheet[0].length) ?? at(WORD, formula, i + sheet[0].length);
        push({ t: word?.[0].startsWith('#') ? 'error' : 'name', text: sheet[0] + (word?.[0] ?? '') });
      }
      continue;
    }
    if (ch === '[') {
      const end = bracketEnd(formula, i);
      push({ t: 'table', text: end < 0 ? formula.slice(i) : formula.slice(i, end) });
      continue;
    }
    const plain = reference('', null, null, false);
    if (plain) {
      push(plain);
      continue;
    }
    const error = ch === '#' ? at(ERROR, formula, i) : null;
    if (error) {
      push({ t: 'error', text: error[0] });
      continue;
    }
    const number = at(NUMBER, formula, i);
    if (number) {
      push({ t: 'number', text: number[0] });
      continue;
    }
    const word = at(WORD, formula, i);
    if (word) {
      const end = i + word[0].length;
      if (formula[end] === '(') push({ t: 'function', text: word[0] });
      else if (formula[end] === '[') {
        const close = bracketEnd(formula, end);
        push({ t: 'table', text: formula.slice(i, close < 0 ? undefined : close) });
      } else push({ t: 'name', text: word[0] });
      continue;
    }
    rest += ch;
    i++;
  }
  flush();
  return out;
}

const joined = (tokens: readonly FormulaToken[]): string => tokens.map((t) => t.text).join('');

/** The cells a reference covers, whole columns and rows included. */
export function boxOf(ref: RefToken): Box {
  const [r1, r2] = ref.rows ? [ref.rows[0].n, ref.rows[1].n] : [1, SHEET_ROW_MAX];
  const [c1, c2] = ref.cols ? [ref.cols[0].n, ref.cols[1].n] : [1, SHEET_COL_MAX];
  return { r1: Math.min(r1, r2), c1: Math.min(c1, c2), r2: Math.max(r1, r2), c2: Math.max(c1, c2) };
}

const mark = (fixed: boolean): string => (fixed ? '$' : '');

/** The same reference with other corners. */
function written(ref: RefToken, rows: RefToken['rows'], cols: RefToken['cols']): string {
  const corner = (k: 0 | 1) => `${cols ? mark(cols[k].fixed) + colName(cols[k].n) : ''}${rows ? mark(rows[k].fixed) + String(rows[k].n) : ''}`;
  return ref.prefix + (ref.single ? corner(0) : `${corner(0)}:${corner(1)}`);
}

export const lost = (prefix: string): string => `${prefix}#REF!`;

/** What happened to one sheet, seen by the references to it. */
export type Shift =
  | { readonly kind: 'insert'; readonly sheet: string; readonly axis: 'row' | 'col'; readonly at: number; readonly count: number }
  | { readonly kind: 'delete'; readonly sheet: string; readonly axis: 'row' | 'col'; readonly at: number; readonly count: number }
  /** Lines `from` to `from + count - 1` now stand in front of what was line `to`. */
  | { readonly kind: 'move'; readonly sheet: string; readonly axis: 'row' | 'col'; readonly from: number; readonly count: number; readonly to: number }
  | { readonly kind: 'rename'; readonly sheet: string; readonly name: string }
  | { readonly kind: 'drop'; readonly sheet: string };

export type LineShift = Extract<Shift, { axis: 'row' | 'col' }>;

const lineMax = (axis: 'row' | 'col'): number => (axis === 'row' ? SHEET_ROW_MAX : SHEET_COL_MAX);

/** Where one line went, or null when it is gone. */
export function shiftLine(n: number, change: LineShift): number | null {
  if (change.kind === 'insert') {
    const to = n >= change.at ? n + change.count : n;
    return to > lineMax(change.axis) ? null : to;
  }
  if (change.kind === 'delete') {
    if (n < change.at) return n;
    return n < change.at + change.count ? null : n - change.count;
  }
  const { from, count, to } = change;
  const end = from + count;
  if (n >= from && n < end) return to > from ? n - from + to - count : n - from + to;
  if (to > from) return n >= end && n < to ? n - count : n;
  return n >= to && n < from ? n + count : n;
}

/** Where the lines `a` to `b` went, or null when none is left. */
export function shiftSpan(a: number, b: number, change: LineShift): readonly [number, number] | null {
  const max = lineMax(change.axis);
  if (a === 1 && b === max) return [a, b];
  if (change.kind === 'insert') {
    if (a >= change.at && a + change.count > max) return null;
    return [a >= change.at ? a + change.count : a, b >= change.at ? Math.min(max, b + change.count) : b];
  }
  if (change.kind === 'delete') {
    const end = change.at + change.count;
    const from = a < change.at ? a : Math.max(a, end) - change.count;
    const to = b < change.at ? b : b < end ? change.at - 1 : b - change.count;
    return from <= to ? [from, to] : null;
  }
  const { from, count, to } = change;
  if (a >= from && b < from + count) {
    const by = (to > from ? to - count : to) - from;
    return [a + by, b + by];
  }
  // A range that held the lines and still holds the place they went to is the same cells.
  if (a <= from && b >= from + count - 1 && to >= a && to <= b + 1) return [a, b];
  const cut = shiftSpan(a, b, { ...change, kind: 'delete', at: from });
  if (!cut) return null;
  const put = to > from ? to - count : to;
  return [cut[0] >= put ? cut[0] + count : cut[0], cut[1] >= put ? cut[1] + count : cut[1]];
}

const PLAIN_NAME = /^[\p{L}_][\p{L}\p{N}_.]*$/u;

/** A sheet's name as a formula writes it, quoted when it has to be. */
export function quoteSheet(name: string): string {
  const plain = PLAIN_NAME.test(name) && !parseCell(name) && !/^(?:R\d*C?\d*|C\d*|TRUE|FALSE)$/i.test(name);
  return plain ? name : `'${name.replaceAll("'", "''")}'`;
}

/** One reference after a change to the sheet it points at. `home` is the formula's own sheet. */
function shiftRef(ref: RefToken, home: string, change: Shift): string {
  if (ref.external || !sameName(ref.sheet ?? home, change.sheet)) return ref.text;
  if (change.kind === 'rename') return ref.sheet === null ? ref.text : `${quoteSheet(change.name)}!${ref.text.slice(ref.prefix.length)}`;
  if (change.kind === 'drop') return ref.sheet === null ? ref.text : lost('');
  const lines = change.axis === 'row' ? ref.rows : ref.cols;
  if (!lines) return ref.text;
  const [a, b] = lines[0].n <= lines[1].n ? lines : [lines[1], lines[0]];
  const to = shiftSpan(a.n, b.n, change);
  if (!to) return lost(ref.prefix);
  if (to[0] === a.n && to[1] === b.n) return ref.text;
  const moved = [{ ...a, n: to[0] }, { ...b, n: to[1] }] as const;
  return change.axis === 'row' ? written(ref, moved, ref.cols) : written(ref, ref.rows, moved);
}

/** The formula after rows or columns of a sheet moved, or the sheet was renamed or removed. */
export function shiftFormula(formula: string, home: string, change: Shift, names?: ReadonlySet<string>): string {
  const tokens = readFormula(formula, names);
  const next = tokens.map((t) => {
    if (t.t === 'ref') return t.toSheet === null ? shiftRef(t, home, change) : t.text;
    // `Sheet1!Rate` follows its sheet's name too.
    const own = t.t === 'name' || t.t === 'error' ? /^(.*)!(?=[^!]+!?$)/s.exec(t.text) : null;
    if (!own || (change.kind !== 'rename' && change.kind !== 'drop')) return t.text;
    const sheet = (own[1] ?? '').replace(/^'(.*)'$/s, '$1').replaceAll("''", "'");
    if (!sameName(sheet, change.sheet)) return t.text;
    return change.kind === 'rename' ? `${quoteSheet(change.name)}!${t.text.slice(own[0].length)}` : lost('');
  });
  return next.join('');
}

/** The rows of a block of a sheet in another order. */
export interface RowOrder {
  readonly sheet: string;
  readonly box: Box;
  /** Where a row went; a row outside the sorted ones stays. */
  readonly to: (n: number) => number;
  /** Whether `Jan:Mar!A1` runs over the sheet. */
  readonly within: (first: string | null, second: string) => boolean;
}

/**
 * The formula with every reference still on the cells it had before the rows were sorted, or the
 * first one that no reference can say any more: some of the sorted rows, which no longer stand together.
 */
export function reorderFormula(formula: string, home: string, order: RowOrder, names?: ReadonlySet<string>): { readonly text: string } | { readonly lost: string } {
  const tokens = readFormula(formula, names);
  const out: string[] = [];
  for (const [i, t] of tokens.entries()) {
    out.push(t.text);
    if (t.t !== 'ref' || t.external || !t.rows || !(t.toSheet === null ? sameName(t.sheet ?? home, order.sheet) : order.within(t.sheet, t.toSheet))) continue;
    const area = boxOf(t);
    const { r1, r2 } = area;
    if (!boxesMeet(area, order.box) || (r1 <= order.box.r1 && r2 >= order.box.r2)) continue;
    const by = order.to(r1) - r1;
    let together = true;
    for (let n = r1; n <= r2 && together; n++) together = order.to(n) - n === by;
    if (together && by === 0) continue;
    // `A2:INDEX(..)` and `OFFSET(A2, ..)` read cells around the one they name.
    const [before = '', after = ''] = [tokens[i - 1], tokens[i + 1]].map((n) => (n?.t === 'text' ? n.text.trim() : ''));
    const around = before.endsWith(':') || after.startsWith(':') || (before.endsWith('(') && /^OFFSET$/i.test(tokens[i - 2]?.text ?? ''));
    const split = area.c1 < order.box.c1 || area.c2 > order.box.c2;
    if (!together || t.toSheet !== null || around || split) return { lost: t.text };
    const [a, b] = t.rows;
    out[i] = written(t, [{ ...a, n: a.n + by }, { ...b, n: b.n + by }], t.cols);
  }
  return { text: out.join('') };
}

/** The formula as it reads when copied `rowDelta` down and `colDelta` right. */
export function translateFormula(formula: string, rowDelta: number, colDelta: number, names?: ReadonlySet<string>): string {
  return translateTokens(readFormula(formula, names), rowDelta, colDelta);
}

export function translateTokens(tokens: readonly FormulaToken[], rowDelta: number, colDelta: number): string {
  if (rowDelta === 0 && colDelta === 0) return joined(tokens);
  return tokens
    .map((t) => {
      if (t.t !== 'ref') return t.text;
      const slide = (pair: readonly [Corner, Corner], by: number) => pair.map((c) => (c.fixed ? c : { ...c, n: c.n + by })) as unknown as readonly [Corner, Corner];
      const rows = t.rows && slide(t.rows, rowDelta);
      const cols = t.cols && slide(t.cols, colDelta);
      const out = (pair: readonly [Corner, Corner] | null, max: number) => pair !== null && pair.some((c) => c.n < 1 || c.n > max);
      return out(rows, SHEET_ROW_MAX) || out(cols, SHEET_COL_MAX) ? lost(t.prefix) : written(t, rows, cols);
    })
    .join('');
}
