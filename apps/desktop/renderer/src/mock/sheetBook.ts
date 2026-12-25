/** One spreadsheet in the mock bridge: enough of main's own book for a screen to be built against. */
import type { CellIn, SheetOp } from '../featureRequests';
import { inverse, isLine, type SheetLine } from '../sheets/lines';

export interface MockCell {
  t: string;
  k: 'n' | 's' | 'b' | 'e';
  f?: string;
  v?: string;
  m?: 'kept' | 'stale' | 'bot' | 'clash';
  b?: true;
}
type Row = (MockCell | null)[];
export interface MockSheet {
  name: string;
  rows: Row[];
  widths: Record<string, number>;
  frozenRows: number;
}
export interface MockFilter {
  col: number;
  values?: string[];
  text?: string;
  min?: number;
  max?: number;
}

const AT = /^([A-Z]+)(\d+)$/;
const column = (letters: string): number => [...letters].reduce((n, c) => n * 26 + c.charCodeAt(0) - 64, 0);
/** `B2` as [row, column], both from 0. */
function place(at: string): [number, number] {
  const m = AT.exec(at);
  return m ? [Number(m[2]) - 1, column(m[1] as string) - 1] : [0, 0];
}
function area(range: string): { top: number; left: number; bottom: number; right: number } {
  const [a = 'A1', b = a] = range.split(':');
  const [top, left] = place(a);
  const [bottom, right] = place(b);
  return { top, left, bottom, right };
}
export const numberCell = (n: number): MockCell => ({ t: n.toLocaleString('en'), k: 'n', v: String(n) });
export const valueOf = (cell: MockCell | null | undefined): number => (cell?.k === 'n' ? Number(cell.v ?? cell.t) : 0);
export const widthOf = (sheet: MockSheet): number => Math.max(0, ...sheet.rows.map((r) => r.length));

function put(sheet: MockSheet, row: number, col: number, cell: MockCell | null): void {
  while (sheet.rows.length <= row) sheet.rows.push([]);
  const cells = sheet.rows[row] as Row;
  while (cells.length < col) cells.push(null);
  cells[col] = cell;
}

/** Only sums of a range or a list are worked out here; any other formula shows its last value, marked old. */
function worked(sheet: MockSheet, f: string, now: MockCell | null | undefined): MockCell {
  const m = /^SUM\(([A-Z]+\d+(?::[A-Z]+\d+)?)\)$/i.exec(f.trim());
  if (!m) return { ...(now ?? { t: '0', k: 'n', v: '0' }), f, m: 'stale' };
  const { top, left, bottom, right } = area((m[1] as string).toUpperCase());
  const cells = sheet.rows.slice(top, bottom + 1).flatMap((r) => r.slice(left, right + 1));
  return { ...numberCell(cells.reduce((sum, c) => sum + valueOf(c), 0)), f };
}

function cellOf(sheet: MockSheet, v: CellIn, now?: MockCell | null): MockCell | null {
  const bold = now?.b ? { b: true as const } : {};
  if (v === null || v === '') return null;
  if (typeof v === 'number') return { ...numberCell(v), ...bold };
  if (typeof v === 'boolean') return { t: v ? 'TRUE' : 'FALSE', k: 'b', ...bold };
  if (typeof v === 'string') return { t: v, k: 's', ...bold };
  return { ...worked(sheet, v.f, now), ...bold };
}

/** The rows and columns, from 0, of the list a sort is about: it ends at an empty row or column, and a total under it stays. */
export function listOf(sheet: MockSheet, op: SheetOp & { op: 'sort' }): { from: number; last: number; left: number; right: number; part: boolean; beside: boolean } | null {
  const held = (r: number, c: number) => Boolean(sheet.rows[r]?.[c]);
  const width = widthOf(sheet);
  const column = op.col - 1;
  const around = (row: number) => {
    let [top, bottom, left, right] = [row, row, column, column];
    const some = (r: number) => Array.from({ length: right - left + 3 }, (_, i) => left - 1 + i).some((c) => held(r, c));
    const any = (c: number) => Array.from({ length: bottom - top + 1 }, (_, i) => top + i).some((r) => held(r, c));
    for (let grew = true; grew; ) {
      grew = false;
      while (some(top - 1)) [top, grew] = [top - 1, true];
      while (some(bottom + 1)) [bottom, grew] = [bottom + 1, true];
      while (any(left - 1)) [left, grew] = [left - 1, true];
      while (any(right + 1)) [right, grew] = [right + 1, true];
    }
    return { top, bottom, left, right };
  };
  const rows = sheet.rows.flatMap((_, r) => (held(r, column) ? [r] : []));
  const asked = op.row === undefined ? rows[0] : op.row - 1;
  if (asked === undefined) return null;
  const { top, bottom, left, right } = around(asked);
  // Which of two lists is meant is not for the mock to guess either.
  if (op.row === undefined && rows.some((r) => r > bottom)) return null;
  const cells = (r: number) => Array.from({ length: right - left + 1 }, (_, i) => sheet.rows[r]?.[left + i] ?? null);
  const header = op.header ?? (top === 0 && op.firstRow ? op.firstRow === 'headings' : cells(top).every((c) => c?.k === 's'));
  const from = Math.max(top + (header ? 1 : 0), sheet.frozenRows);
  const last = cells(bottom).some((c) => c?.f?.startsWith('SUM(')) ? bottom - 1 : bottom;
  if (from >= last) return null;
  const beside = sheet.rows.slice(from, last + 1).some((r) => r.some((c, i) => c && (i < left || i > right)));
  const part = beside || sheet.rows.some((r, i) => (i < from - 1 || i > last) && r.slice(0, width).some(Boolean));
  return { from, last, left, right, part, beside };
}

/** Does one operation. Answers how many cells it touched, or null when the book cannot take it. */
export function apply(sheets: MockSheet[], op: SheetOp): number | null {
  if (op.op === 'addSheet') {
    if (sheets.some((s) => s.name === op.name)) return null;
    sheets.push({ name: op.name, rows: [], widths: {}, frozenRows: 0 });
    return 0;
  }
  const sheet = sheets.find((s) => s.name === op.sheet);
  if (!sheet) return null;
  switch (op.op) {
    case 'renameSheet':
      if (sheets.some((s) => s !== sheet && s.name === op.name)) return null;
      sheet.name = op.name;
      return 0;
    case 'deleteSheet':
      if (sheets.length === 1) return null;
      sheets.splice(sheets.indexOf(sheet), 1);
      return 0;
    case 'set':
      for (const { at, v } of op.cells) {
        const [row, col] = place(at);
        put(sheet, row, col, cellOf(sheet, v, sheet.rows[row]?.[col]));
      }
      return op.cells.length;
    case 'append':
      for (const cells of op.rows) sheet.rows.push(cells.map((v) => cellOf(sheet, v)));
      return op.rows.reduce((n, r) => n + r.length, 0);
    case 'insert':
      if (op.axis === 'row') sheet.rows.splice(op.at - 1, 0, ...Array.from({ length: op.count }, () => []));
      else for (const r of sheet.rows) if (r.length >= op.at) r.splice(op.at - 1, 0, ...Array.from({ length: op.count }, () => null));
      return op.count;
    case 'delete':
      if (op.axis === 'row') sheet.rows.splice(op.at - 1, op.count);
      else for (const r of sheet.rows) r.splice(op.at - 1, op.count);
      return op.count;
    case 'move': {
      const to = (op.to > op.from ? op.to - op.count : op.to) - 1;
      if (op.axis === 'row') sheet.rows.splice(to, 0, ...sheet.rows.splice(op.from - 1, op.count));
      else for (const r of sheet.rows) r.splice(to, 0, ...r.splice(op.from - 1, op.count));
      return op.count;
    }
    case 'sort': {
      const list = listOf(sheet, op);
      if (!list) return null;
      const { from, last, left, right } = list;
      const rows = sheet.rows.slice(from, last + 1);
      const by = op.dir === 'asc' ? 1 : -1;
      const key = (r: Row) => r[op.col - 1];
      const cells = rows.map((r) => Array.from({ length: right - left + 1 }, (_, i) => r[left + i] ?? null));
      const order = rows.map((_, i) => i).sort((i, j) => {
        const [a, b] = [rows[i] as Row, rows[j] as Row];
        const [x, y] = [key(a), key(b)];
        // Empty cells stay last either way.
        if (!x || !y) return Number(!x) - Number(!y);
        return by * (x.k === 'n' && y.k === 'n' ? valueOf(x) - valueOf(y) : x.t.localeCompare(y.t, 'en'));
      });
      order.forEach((was, i) => (cells[was] as Row).forEach((cell, c) => (cell || (sheet.rows[from + i]?.length ?? 0) > left + c) && put(sheet, from + i, left + c, cell)));
      return cells.length;
    }
    case 'fill': {
      const [from, to] = [area(op.from), area(op.to)];
      let touched = 0;
      for (let row = to.top; row <= to.bottom; row++) {
        for (let col = to.left; col <= to.right; col++) {
          if (row >= from.top && row <= from.bottom && col >= from.left && col <= from.right) continue;
          const source = sheet.rows[from.top + ((row - to.top) % (from.bottom - from.top + 1))]?.[from.left + ((col - to.left) % (from.right - from.left + 1))];
          put(sheet, row, col, source ? { ...source } : null);
          touched += 1;
        }
      }
      return touched;
    }
    case 'format': {
      const { top, left, bottom, right } = area(op.range);
      let touched = 0;
      for (const cell of sheet.rows.slice(top, bottom + 1).flatMap((r) => r.slice(left, right + 1))) {
        if (!cell) continue;
        touched += 1;
        if (op.bold === true) cell.b = true;
        if (op.bold === false) delete cell.b;
        if (op.format && cell.k === 'n') cell.t = shown(valueOf(cell), op.format, op.currency);
      }
      return touched;
    }
    case 'width':
      sheet.widths[String(op.col)] = op.px;
      return 0;
  }
}

function shown(n: number, format: string, currency = 'USD'): string {
  if (format === 'money') return n.toLocaleString('en', { style: 'currency', currency });
  if (format === 'percent') return n.toLocaleString('en', { style: 'percent', maximumFractionDigits: 2 });
  if (format === 'number') return n.toLocaleString('en', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  return format === 'general' ? n.toLocaleString('en') : String(n);
}

/** Works every formula out again after an edit. */
export function recount(sheet: MockSheet): void {
  for (const row of sheet.rows) {
    row.forEach((cell, i) => {
      if (cell?.f !== undefined) row[i] = { ...worked(sheet, cell.f, cell), ...(cell.b && { b: true as const }) };
    });
  }
}

/** How a list of changes moved the lines of each sheet, as main tells the window; null where rows were put in order. */
export function movesOf(ops: readonly SheetOp[], back = false): Map<string, SheetLine[] | null> {
  const out = new Map<string, SheetLine[] | null>();
  for (const op of back ? [...ops].reverse() : ops) {
    if (op.op === 'sort' || op.op === 'renameSheet' || op.op === 'deleteSheet') out.set(op.sheet, null);
    else if (isLine(op) && out.get(op.sheet) !== null) out.set(op.sheet, [...(out.get(op.sheet) ?? []), back ? inverse(op) : op]);
  }
  return out;
}

/** The rows a filter leaves, by number. The frozen ones, or the first, are the headings and stay. */
export function kept(sheet: MockSheet, filters: readonly MockFilter[]): number[] {
  return sheet.rows.flatMap((row, i) => {
    const fits = filters.every((f) => {
      const cell = row[f.col - 1];
      const text = cell?.t ?? '';
      if (f.values && !f.values.includes(text)) return false;
      if (f.text !== undefined && !text.toLowerCase().includes(f.text.toLowerCase())) return false;
      if ((f.min !== undefined || f.max !== undefined) && cell?.k !== 'n') return false;
      return (f.min === undefined || valueOf(cell) >= f.min) && (f.max === undefined || valueOf(cell) <= f.max);
    });
    return i < Math.max(1, sheet.frozenRows) || fits ? [i + 1] : [];
  });
}
