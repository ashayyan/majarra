import { type CellIn, type SheetOp, SHEET_ROW_MAX } from '@majarra/shared';
import { type Area, type Box, boxName, inBox, parseBox, parseCell } from './address.js';
import { XmlCells } from './cell-xml.js';
import { badOp, type Changed, changed, locked, type Put, put, type Refused, sheetNameProblem, spilled, type ValueOf } from './change.js';
import { encodeCsv } from './csv.js';
import { type Cell, RowTable } from './grid.js';
import { readFormula, translateFormula } from './refs.js';
import { Sheet } from './sheet.js';
import { applyStructure } from './structure.js';
import { tablesOf, renameColumn, resizeTable, type Table } from './tables.js';
import { toCharacters, type Workbook } from './workbook.js';
import { attr, child, childrenOf, escapeAttr, isTrue, prefixOf, withAttr, XmlEdits } from './xml.js';

type Op<K extends SheetOp['op']> = Extract<SheetOp, { op: K }>;

/** Applies one edit. The workbook it was given stays as it is, so going back is keeping that one. */
export function applyOp(book: Workbook, op: SheetOp, values?: ValueOf): Changed | Refused {
  if (op.op === 'addSheet') return addSheet(book, op.name);
  const sheet = book.sheet(op.sheet);
  if (!sheet) return badOp(`There is no sheet named ${op.sheet}.`);
  switch (op.op) {
    case 'set':
      return set(book, sheet, op);
    case 'append':
      return append(book, sheet, op);
    case 'fill':
      return fill(book, sheet, op);
    case 'format':
      return format(book, sheet, op);
    case 'width':
      return width(book, sheet, op);
    default:
      return applyStructure(book, sheet, op, values);
  }
}

const CSV_FORMULA = 'A CSV file holds no formulas. Save it as an Excel file to use formulas.';
const CSV_LOOK = 'A CSV file holds only text. Save it as an Excel file to use formats, widths and more sheets.';

/** A content for one place. `look` is the style it gets, the place's own when it is missing. */
interface Entry {
  readonly r: number;
  readonly c: number;
  readonly v: CellIn;
  readonly look?: number;
}

function set(book: Workbook, sheet: Sheet, op: Op<'set'>): Changed | Refused {
  const entries: Entry[] = [];
  for (const { at, v } of op.cells) {
    const place = parseCell(at);
    if (!place) return badOp(`${at} is past the end of a sheet.`);
    entries.push({ ...place, v });
  }
  return write(book, sheet, entries);
}

function append(book: Workbook, sheet: Sheet, op: Op<'append'>): Changed | Refused {
  const { rows: last, cols } = sheet.size;
  if (last + op.rows.length > SHEET_ROW_MAX) return badOp('The sheet has no room for that many rows.');
  // New rows look like the last one, unless that is only the headings.
  const above = last > 1 ? sheet.row(last) : undefined;
  const entries = op.rows.flatMap((row, i) => {
    const full = book.csv ? Array.from({ length: Math.max(row.length, cols) }, (_, c) => row[c] ?? null) : row;
    return full.map((v, c): Entry => {
      const look = above?.cell(c + 1)?.s;
      return { r: last + 1 + i, c: c + 1, v, ...(look === undefined ? {} : { look }) };
    });
  });
  return write(book, sheet, entries);
}

/** Puts contents in cells and keeps the tables they belong to right. */
function write(book: Workbook, sheet: Sheet, entries: readonly Entry[]): Changed | Refused {
  for (const { r, c, v } of entries) {
    if (spilled(sheet, r, c)) return locked('array_formula');
    if (sheet.merges.some((box) => inBox(box, r, c) && (r !== box.r1 || c !== box.c1))) return badOp(`${boxName({ r1: r, c1: c, r2: r, c2: c })} is inside a merged cell. Only its first cell can be edited.`);
    if (!book.origin.csv && typeof v === 'object' && v !== null && readFormula(v.f).some((t) => t.t === 'ref' && t.external)) return badOp('A formula here cannot point at another file.');
    if (!book.origin.csv || v === null) continue;
    if (typeof v === 'object') return badOp(CSV_FORMULA);
    if (typeof v === 'string' && !encodeCsv(v, book.origin.csv.encoding)) return badOp('This CSV file is in an old encoding that has no place for one of these characters. Save it as an Excel file to keep them.');
  }
  const headed = headings(book, sheet, entries);
  if ('ok' in headed) return headed;
  const grown = growTables(headed.parts, sheet, headed.entries);
  let reformed = false;
  const puts = grown.entries.map(({ r, c, v, look }): Put => {
    const old = sheet.cell(r, c);
    const under = sheet.lookAt(r, c);
    const s = old?.s ?? look ?? under;
    if (old?.f != null || (typeof v === 'object' && v !== null)) reformed = true;
    const gone = (v === null || v === '') && s === 0 && under === 0 && !book.csv;
    return { r, c, cell: gone ? null : sheet.codec.make(r, c, s, v, old) };
  });
  const next = book.withSheet(put(sheet, puts), { parts: grown.parts, reformed: book.reformed || reformed });
  return changed(next, puts.map(({ r, c }) => ({ sheet: sheet.name, r1: r, c1: c, r2: r, c2: c })));
}

/** A table's heading cell and the name of its column are the same words in the file. */
function headings(book: Workbook, sheet: Sheet, entries: readonly Entry[]): Refused | { parts: Workbook['parts']; entries: readonly Entry[] } {
  let { parts } = book;
  const out = [...entries];
  for (const [i, entry] of entries.entries()) {
    const table = tablesOf(parts, sheet.part).find((t) => t.header && entry.r === t.box.r1 && entry.c >= t.box.c1 && entry.c <= t.box.c2);
    if (!table) continue;
    const at = entry.c - table.box.c1;
    const old = table.columns[at] ?? '';
    const name = typeof entry.v === 'string' || typeof entry.v === 'number' ? String(entry.v) : '';
    if (name === old) continue;
    if (name.trim() === '') return badOp('A column of a table needs a heading.');
    if (name.length > 255) return badOp('A heading of a table has up to 255 characters.');
    if (table.columns.some((other, k) => k !== at && other.toLowerCase() === name.toLowerCase())) return badOp(`The table already has a column named ${name}.`);
    if (columnIsNamed(book, old)) return locked('table_columns');
    parts = parts.with([[table.part, renameColumn(parts.text(table.part) ?? '', table, at, name)]]);
    out[i] = { ...entry, v: name };
  }
  return { parts, entries: out };
}

/** Whether a formula names this table column, as `Sales[Price]` does. */
function columnIsNamed(book: Workbook, column: string): boolean {
  const name = `[${column.replace(/[[\]#'@]/g, "'$&").toLowerCase()}]`;
  const names = (f: string) => {
    const text = f.toLowerCase();
    return text.includes(name) || text.includes(`[@${name.slice(1)}`);
  };
  return (
    book.names.some((n) => names(n.formula)) ||
    book.sheets.some((sheet) => {
      let found = tablesOf(book.parts, sheet.part).some((t) => names(book.parts.text(t.part) ?? ''));
      sheet.rows.each((row) => {
        if (!found && row.formulas) found = row.cells.some((cell) => cell.f !== null && names(cell.f));
      });
      return found;
    })
  );
}

/** Typing right under a table makes it one row longer, with the formulas its columns repeat. */
function growTables(start: Workbook['parts'], sheet: Sheet, entries: readonly Entry[]): { parts: Workbook['parts']; entries: readonly Entry[] } {
  let parts = start;
  const out = [...entries];
  const rows = new Map<number, Set<number>>();
  for (const { r, c, v } of entries) if (v !== null && v !== '') rows.set(r, (rows.get(r) ?? new Set()).add(c));
  for (const table of tablesOf(start, sheet.part)) {
    if (table.totals) continue;
    const { c1, c2 } = table.box;
    let { r2 } = table.box;
    const free = (r: number) => !sheet.row(r)?.cells.some((cell) => cell.c >= c1 && cell.c <= c2 && (cell.k !== 'z' || cell.f !== null));
    while (free(r2 + 1) && [...(rows.get(r2 + 1) ?? [])].some((c) => c >= c1 && c <= c2)) {
      r2++;
      out.push(...repeated(sheet, table, r2, rows.get(r2) ?? new Set()));
    }
    if (r2 !== table.box.r2) parts = parts.with([[table.part, resizeTable(parts.text(table.part) ?? '', table, { ...table.box, r2 })]]);
  }
  return { parts, entries: out };
}

function repeated(sheet: Sheet, table: Table, r: number, given: ReadonlySet<number>): Entry[] {
  const above = sheet.row(table.box.r2);
  return childrenOf(child(table.root, 'tableColumns'), 'tableColumn').flatMap((node, i) => {
    const c = table.box.c1 + i;
    const cell = above?.cell(c);
    if (given.has(c) || !child(node, 'calculatedColumnFormula') || !cell || cell.f === null) return [];
    return [{ r, c, v: { f: translateFormula(cell.f, r - table.box.r2, 0) }, look: cell.s }];
  });
}

const FILL_MAX = 200_000;
const mod = (n: number, by: number): number => ((n % by) + by) % by;

function fill(book: Workbook, sheet: Sheet, op: Op<'fill'>): Changed | Refused {
  const from = parseBox(op.from);
  const to = parseBox(op.to);
  if (!from || !to) return badOp('That range is past the end of a sheet.');
  if ((to.r2 - to.r1 + 1) * (to.c2 - to.c1 + 1) > FILL_MAX) return badOp('A fill covers up to 200,000 cells.');
  const height = from.r2 - from.r1 + 1;
  const breadth = from.c2 - from.c1 + 1;
  const down = to.c1 >= from.c1 && to.c2 <= from.c2;
  const steps = new Map<number, ReturnType<typeof series>>();
  const stepOf = (line: number) => {
    let step = steps.get(line);
    if (step === undefined) steps.set(line, (step = series(sheet, from, line, down)));
    return step;
  };
  const names = book.nameSet;
  const entries: Entry[] = [];
  const errors: { r: number; c: number }[] = [];
  for (let r = to.r1; r <= to.r2; r++) {
    for (let c = to.c1; c <= to.c2; c++) {
      if (inBox(from, r, c)) continue;
      const sr = from.r1 + mod(r - from.r1, height);
      const sc = from.c1 + mod(c - from.c1, breadth);
      const cell = sheet.cell(sr, sc);
      const look = cell?.s ?? sheet.lookAt(sr, sc);
      const step = stepOf(down ? sc : sr);
      const v = step ? Number((step.first + step.by * (down ? r - from.r1 : c - from.c1)).toPrecision(15)) : contentOf(cell, r - sr, c - sc, names);
      entries.push({ r, c, v, look });
      if (isError(cell)) errors.push({ r, c });
    }
  }
  const filled = write(book, sheet, entries);
  if (!filled.ok || book.csv) return filled;
  const next = withErrors(filled.book, sheet.name, errors);
  // A fill copies the look over whatever the place had.
  const now = next.sheet(sheet.name) ?? sheet;
  const codec = now.codec as XmlCells;
  const puts = entries.flatMap(({ r, c, look = 0 }): Put[] => {
    const cell = now.cell(r, c);
    return cell && cell.s !== look ? [{ r, c, cell: codec.withLook(cell, look) }] : [];
  });
  return changed(next.withSheet(put(now, puts)), [{ sheet: sheet.name, ...to }]);
}

export const isError = (cell: Cell | undefined): boolean => cell?.k === 'e' && cell.f === null;

/** Makes errors of the words an edit wrote for them. A table's heading stays words. */
export function withErrors(book: Workbook, name: string, places: readonly { readonly r: number; readonly c: number }[]): Workbook {
  const sheet = book.sheet(name);
  if (!sheet || places.length === 0 || !(sheet.codec instanceof XmlCells)) return book;
  const { codec } = sheet;
  const headed = tablesOf(book.parts, sheet.part).filter((t) => t.header);
  const puts = places.flatMap(({ r, c }): Put[] => {
    const cell = sheet.cell(r, c);
    if (typeof cell?.v !== 'string' || headed.some(({ box }) => r === box.r1 && c >= box.c1 && c <= box.c2)) return [];
    return [{ r, c, cell: codec.makeError(r, cell, cell.v) }];
  });
  return book.withSheet(put(sheet, puts));
}

/** Two or more numbers in even steps go on in the same steps. */
function series(sheet: Sheet, from: Box, line: number, down: boolean): { first: number; by: number } | null {
  const cells = down
    ? Array.from({ length: from.r2 - from.r1 + 1 }, (_, i) => sheet.cell(from.r1 + i, line))
    : Array.from({ length: from.c2 - from.c1 + 1 }, (_, i) => sheet.cell(line, from.c1 + i));
  const numbers = cells.flatMap((cell) => (cell?.f === null && typeof cell.v === 'number' ? [cell.v] : []));
  const [first = 0, second = 0] = numbers;
  if (numbers.length < 2 || numbers.length < cells.length) return null;
  const by = second - first;
  return numbers.every((n, i) => Math.abs(n - (first + by * i)) <= Math.abs(by) * 1e-9) ? { first, by } : null;
}

/** What a cell holds, in the form an edit gives it, for a place `rows` down and `cols` right. */
export function contentOf(cell: Cell | undefined, rows: number, cols: number, names: ReadonlySet<string>): CellIn {
  if (!cell) return null;
  if (cell.f !== null) return { f: rows === 0 && cols === 0 ? cell.f : translateFormula(cell.f, rows, cols, names) };
  return cell.v;
}

const SYMBOLS: Readonly<Record<string, string>> = { USD: '[$$-409]', EUR: '[$€-2]\\ ', GBP: '[$£-809]', JPY: '[$¥-411]', INR: '[$₹-4009]\\ ', KRW: '[$₩-412]' };

/** The format code for a kind of value, as Excel's own dialog writes it. */
export function formatCode(format: NonNullable<Op<'format'>['format']>, currency?: string): string | null {
  switch (format) {
    case 'general':
      return 'General';
    case 'number':
      return '#,##0.00';
    case 'percent':
      return '0.00%';
    case 'date':
      return 'yyyy\\-mm\\-dd';
    case 'text':
      return '@';
    case 'money': {
      if (!currency) return null;
      const digits = new Intl.NumberFormat('en', { style: 'currency', currency }).resolvedOptions().maximumFractionDigits ?? 2;
      return `${SYMBOLS[currency] ?? `[$${currency}]\\ `}#,##0${digits > 0 ? `.${'0'.repeat(digits)}` : ''}`;
    }
  }
}

/** Past this many cells only the part of a range that is in use gets a look of its own. */
const FORMAT_BLANKS = 20_000;

function format(book: Workbook, sheet: Sheet, op: Op<'format'>): Changed | Refused {
  if (book.csv) return badOp(CSV_LOOK);
  let box = parseBox(op.range);
  if (!box) return badOp('That range is past the end of a sheet.');
  if (op.format === undefined && op.bold === undefined) return badOp('Say which format to use, or whether the text is bold.');
  const code = op.format === undefined ? undefined : formatCode(op.format, op.currency);
  if (code === null) return badOp('Say which currency, such as USD.');
  const { rows, cols } = sheet.size;
  if ((box.r2 - box.r1 + 1) * (box.c2 - box.c1 + 1) > FORMAT_BLANKS) box = { ...box, r2: Math.min(box.r2, rows), c2: Math.min(box.c2, cols) };
  const codec = sheet.codec as XmlCells;
  const looks = new Map<number, number>();
  let { styles, parts } = book;
  const lookFor = (s: number): number => {
    let next = looks.get(s);
    if (next === undefined) {
      const made = styles.with(s, { ...(code === undefined ? {} : { code }), ...(op.bold === undefined ? {} : { bold: op.bold }) });
      ({ styles } = made);
      looks.set(s, (next = made.s));
    }
    return next;
  };
  const puts: Put[] = [];
  for (let r = box.r1; r <= box.r2; r++) {
    for (let c = box.c1; c <= box.c2; c++) {
      const cell = sheet.cell(r, c);
      const s = lookFor(cell?.s ?? sheet.lookAt(r, c));
      if (cell ? cell.s === s : s === sheet.lookAt(r, c)) continue;
      puts.push({ r, c, cell: cell ? codec.withLook(cell, s) : codec.make(r, c, s, null, undefined) });
    }
  }
  if (styles !== book.styles && book.stylesPart === null) {
    const name = 'xl/styles.xml';
    parts = parts.add(name, 'application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml', styles.text).relate(book.origin.workbookPart, 'styles', name).parts;
  }
  return changed(book.withSheet(put(sheet, puts), { styles, parts }), [{ sheet: sheet.name, ...box }]);
}

function width(book: Workbook, sheet: Sheet, op: Op<'width'>): Changed | Refused {
  if (book.csv) return badOp(CSV_LOOK);
  const root = sheet.root;
  if (!root) return locked('unknown_part');
  const p = prefixOf(root);
  const sized = (open: string) => withAttr(withAttr(withAttr(withAttr(open, 'hidden', null), 'bestFit', null), 'width', toCharacters(op.px)), 'customWidth', 1);
  const runs = sheet.columns.flatMap((run) => {
    if (op.col < run.from || op.col > run.to) return [run];
    const part = (from: number, to: number, open: string) => (from > to ? [] : [{ from, open: withAttr(withAttr(open, 'min', from), 'max', to) }]);
    return [...part(run.from, op.col - 1, run.open), ...part(op.col, op.col, sized(run.open)), ...part(op.col + 1, run.to, run.open)];
  });
  if (!runs.some((run) => run.from === op.col)) runs.push({ from: op.col, open: sized(`<${p}col min="${String(op.col)}" max="${String(op.col)}"/>`) });
  const text = runs.sort((a, b) => a.from - b.from).map((run) => run.open).join('');
  const edits = new XmlEdits(sheet.frame);
  const cols = child(root, 'cols');
  const data = child(root, 'sheetData');
  if (cols) edits.inner(cols, text);
  else if (data) edits.replace(data.start, data.start, `<${p}cols>${text}</${p}cols>`);
  const next = book.withSheet(sheet.with({ frame: edits.toString() }));
  return changed(next, []);
}

const WORKSHEET = 'application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml';

function addSheet(book: Workbook, name: string): Changed | Refused {
  if (book.csv) return badOp(CSV_LOOK);
  const root = book.workbookRoot;
  const list = child(root, 'sheets');
  if (!root || !list) return locked('unknown_part');
  if (isTrue(attr(child(root, 'workbookProtection')?.open ?? '', 'lockStructure'))) return locked('protected');
  const problem = sheetNameProblem(name, list.children.map((n) => attr(n.open, 'name') ?? ''));
  if (problem) return badOp(problem);
  const { workbookPart } = book.origin;
  const folder = workbookPart.replace(/[^/]*$/, '');
  let n = book.sheets.length + 1;
  while (book.parts.has(`${folder}worksheets/sheet${String(n)}.xml`)) n++;
  const part = `${folder}worksheets/sheet${String(n)}.xml`;
  const frame = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<worksheet xmlns="${/\sxmlns(?::[^\s=]+)?="([^"]*\/main)"/.exec(root.open)?.[1] ?? 'http://schemas.openxmlformats.org/spreadsheetml/2006/main'}"><sheetData/></worksheet>`;
  const related = book.parts.add(part, WORKSHEET, frame).relate(workbookPart, 'worksheet', part);
  const p = prefixOf(root);
  // The prefix relationships go by is the one the other sheets use.
  const r = /\s([^\s/>=:]+):id\s*=/.exec(list.children[0]?.open ?? '')?.[1] ?? 'r';
  const id = Math.max(0, ...list.children.map((node) => Number(attr(node.open, 'sheetId') ?? 0))) + 1;
  const edits = new XmlEdits(book.parts.text(workbookPart) ?? '');
  edits.replace(list.innerEnd, list.innerEnd, `<${p}sheet name="${escapeAttr(name)}" sheetId="${String(id)}" ${r}:id="${related.id}"/>`);
  const sheet = new Sheet(new XmlCells('', () => [], book.nameSet, book.date1904), {
    id: Math.max(0, ...book.sheets.map((s) => s.id)) + 1,
    name,
    part,
    hidden: false,
    rows: RowTable.empty,
    frame,
    layout: {},
    spills: [],
  });
  const next = book.with({ parts: related.parts.with([[workbookPart, edits.toString()]]), sheets: [...book.sheets, sheet] });
  const area: Area = { sheet: name, r1: 1, c1: 1, r2: 1, c2: 1 };
  return changed(next, [area]);
}
