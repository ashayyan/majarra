import {
  type SHEET_PROBLEMS,
  SHEET_CELLS_MAX,
  SHEET_FILE_BYTES_MAX,
  SHEET_OPEN_BYTES_MAX,
  SHEET_ROW_MAX,
  type SheetBookView,
} from '@majarra/shared';
import { patchZip, readZip, zipOpenSize } from '../documents/zip.js';
import { type Area, boxName, colNumber, parseBox, sameName } from './address.js';
import { CsvCells } from './csv-cells.js';
import { csvText, type CsvFile, readCsv, writeCsv } from './csv.js';
import { richText, XmlCells } from './cell-xml.js';
import { type Cell, type CellKind, type CellValue, Row, RowTable } from './grid.js';
import { formatNumber, formatText } from './number-format.js';
import { Parts } from './parts.js';
import { Sheet } from './sheet.js';
import { NEW_STYLES, Styles } from './styles.js';
import { attr, child, childrenOf, escapeText, isTrue, unescapeXml, withAttr, XmlEdits, type XmlNode } from './xml.js';

export type SheetProblem = (typeof SHEET_PROBLEMS)[number];
export type BookKind = SheetBookView['kind'];
export type SheetTab = Omit<SheetBookView['tabs'][number], 'lock'>;

/** What a formula came to: how it is written back when a book is saved. */
export interface CellResult {
  readonly k: CellKind;
  readonly v: CellValue;
}

/** What the calculator says about a book that is being saved. */
export interface Results {
  /** Undefined leaves the result that is in the file. `stale` ones are out of date until Excel works them out. */
  value(sheet: string, r: number, c: number): (CellResult & { readonly stale?: boolean }) | undefined;
  /** Some results have to be worked out again by Excel. */
  readonly stale: boolean;
}

export interface DefinedName {
  readonly name: string;
  readonly formula: string;
  /** The only sheet it counts on, or null. */
  readonly sheet: string | null;
}

/** What stays the same in every version of an open file. */
interface Origin {
  readonly bytes: Uint8Array;
  readonly sheets: ReadonlyMap<string, Sheet>;
  readonly workbookPart: string;
  readonly stylesText: string;
  readonly csv: (CsvFile & { readonly closed: boolean }) | null;
}

interface BookParts {
  readonly kind: BookKind;
  readonly origin: Origin;
  readonly parts: Parts;
  readonly sheets: readonly Sheet[];
  readonly styles: Styles;
  /** Whether cells with a formula were added, changed, moved or taken away. */
  readonly reformed: boolean;
}

/** The px of one character of the usual font. */
const CHARACTER = 7;
const WIDTH_MAX = 800;
export const toPixels = (width: number): number => Math.min(WIDTH_MAX, Math.round(width * CHARACTER));
export const toCharacters = (px: number): number => Math.round((px / CHARACTER) * 256) / 256;

/**
 * An open workbook or CSV at one moment. Every edit gives a new `Workbook` that shares what it did
 * not touch, so going back is keeping the one from before. Saving patches the file it came from:
 * parts, rows and cells nobody edited go back as they were.
 */
export class Workbook implements BookParts {
  readonly kind: BookKind;
  readonly origin: Origin;
  readonly parts: Parts;
  readonly sheets: readonly Sheet[];
  readonly styles: Styles;
  readonly reformed: boolean;
  #names: readonly DefinedName[] | undefined;

  constructor(parts: BookParts) {
    this.kind = parts.kind;
    this.origin = parts.origin;
    this.parts = parts.parts;
    this.sheets = parts.sheets;
    this.styles = parts.styles;
    this.reformed = parts.reformed;
  }

  with(change: Partial<Pick<BookParts, 'parts' | 'sheets' | 'styles' | 'reformed'>>): Workbook {
    return new Workbook({ kind: this.kind, origin: this.origin, parts: this.parts, sheets: this.sheets, styles: this.styles, reformed: this.reformed, ...change });
  }

  withSheet(sheet: Sheet, more: Partial<Pick<BookParts, 'parts' | 'styles' | 'reformed'>> = {}): Workbook {
    return this.with({ ...more, sheets: this.sheets.map((s) => (s.id === sheet.id ? sheet : s)) });
  }

  /** The same workbook with cells that say more about themselves; the file it gives stays the same. */
  noted(note: (cell: Cell, sheet: Sheet, r: number) => Cell, areas: readonly Area[]): Workbook {
    const sheets = this.sheets.map((sheet) => {
      const changes = new Map<number, Row>();
      for (const area of areas) {
        if (area.sheet !== sheet.name) continue;
        for (let r = area.r1; r <= Math.min(area.r2, sheet.size.rows); r++) {
          const row = changes.get(r) ?? sheet.row(r);
          if (row) changes.set(r, row.noted(row.cells.map((cell) => (cell.c >= area.c1 && cell.c <= area.c2 ? note(cell, sheet, r) : cell))));
        }
      }
      return changes.size > 0 ? sheet.with({ rows: sheet.rows.with(changes) }) : sheet;
    });
    return this.with({ sheets });
  }

  /** One cell in another format or weight. */
  withLook(name: string, r: number, c: number, look: { readonly code: string; readonly bold: boolean }): Workbook {
    const sheet = this.sheet(name);
    const row = sheet?.row(r)?.placed(r);
    const cell = row?.cell(c);
    if (!sheet || !row || !cell || !(sheet.codec instanceof XmlCells)) return this;
    const { codec } = sheet;
    const made = this.styles.with(cell.s, look);
    if (made.s === cell.s) return this;
    const next = row.with(row.cells.map((other) => (other === cell ? codec.withLook(cell, made.s) : other)));
    return this.withSheet(sheet.with({ rows: sheet.rows.with(new Map([[r, next]])) }), { styles: made.styles });
  }

  /** This version as the one the file on disk holds, so that only later changes are written. */
  asOpened(): Workbook {
    return new Workbook({ kind: this.kind, origin: { ...this.origin, sheets: new Map(this.sheets.map((s) => [s.part, s])) }, parts: this.parts, sheets: this.sheets, styles: this.styles, reformed: this.reformed });
  }

  get csv(): boolean {
    return this.origin.csv !== null;
  }

  get workbookRoot(): XmlNode | null {
    return this.parts.root(this.origin.workbookPart);
  }

  get stylesPart(): string | null {
    return this.parts.relations(this.origin.workbookPart).find((r) => r.type === 'styles')?.target ?? null;
  }

  get date1904(): boolean {
    return isTrue(attr(child(this.workbookRoot, 'workbookPr')?.open ?? '', 'date1904'));
  }

  /** Whether formulas point at other files, or did. */
  get links(): boolean {
    return this.parts.relations(this.origin.workbookPart).some((r) => r.type === 'externalLink');
  }

  /** Every `<sheet>` of the workbook, charts on sheets of their own included, in order. */
  get sheetNodes(): XmlNode[] {
    return childrenOf(child(this.workbookRoot, 'sheets'), 'sheet');
  }

  /** Whether the program that wrote the file left it to the next one to work out its formulas. */
  get unsettled(): boolean {
    const calc = child(this.workbookRoot, 'calcPr')?.open ?? '';
    return isTrue(attr(calc, 'fullCalcOnLoad')) && attr(calc, 'calcCompleted') !== '0';
  }

  get names(): readonly DefinedName[] {
    const text = this.parts.text(this.origin.workbookPart) ?? '';
    return (this.#names ??= childrenOf(child(this.workbookRoot, 'definedNames'), 'definedName').map((n) => {
      const local = attr(n.open, 'localSheetId');
      return {
        name: attr(n.open, 'name') ?? '',
        formula: unescapeXml(text.slice(n.innerStart, n.innerEnd)),
        sheet: local === undefined ? null : (attr(this.sheetNodes[Number(local)]?.open ?? '', 'name') ?? null),
      };
    }));
  }

  get nameSet(): ReadonlySet<string> {
    return new Set(this.names.map((n) => n.name.toLowerCase()));
  }

  sheet(name: string): Sheet | undefined {
    return this.sheets.find((s) => sameName(s.name, name));
  }

  cell(sheet: string, r: number, c: number): Cell | undefined {
    return this.sheet(sheet)?.cell(r, c);
  }

  /** The tabs a person sees; `lock` is added by who knows it. */
  tabs(): SheetTab[] {
    return this.sheets.filter((s) => !s.hidden).map((s) => this.tabOf(s));
  }

  tabOf(sheet: Sheet): SheetTab {
    const { rows, cols, hidden } = sheet.size;
    const view = childrenOf(child(sheet.root, 'sheetViews'), 'sheetView')[0];
    const pane = child(view, 'pane')?.open ?? '';
    const frozen = /^frozen/.test(attr(pane, 'state') ?? '');
    const widths: Record<string, number> = {};
    const usual = Number(attr(child(sheet.root, 'sheetFormatPr')?.open ?? '', 'defaultColWidth') ?? 0);
    if (usual > 0) for (let c = 1; c <= cols; c++) widths[String(c)] = toPixels(usual);
    for (const run of sheet.columns) {
      if (run.width === null && !run.hidden) continue;
      for (let c = run.from; c <= Math.min(run.to, cols + 26); c++) widths[String(c)] = run.hidden ? 0 : toPixels(run.width ?? 0);
    }
    return {
      name: sheet.name,
      rows,
      cols,
      frozenRows: frozen ? Number(attr(pane, 'ySplit') ?? 0) : 0,
      frozenCols: frozen ? Number(attr(pane, 'xSplit') ?? 0) : 0,
      widths,
      hiddenRows: hidden,
      merges: sheet.merges.slice(0, 5000).map(boxName),
    };
  }

  /** What a cell shows, for its own content or for `result`, what its formula came to. */
  shown(cell: Cell, result: CellResult = cell): string {
    if (this.origin.csv) return csvText(cell.raw);
    const { k, v } = result;
    if (k === 'z' || v === null) return '';
    if (typeof v === 'boolean') return v ? 'TRUE' : 'FALSE';
    const { code } = this.styles.look(cell.s);
    if (typeof v === 'number') return formatNumber(v, code, this.date1904).trim();
    return k === 'e' ? v : formatText(v, code);
  }

  /** The shown words of the sheets a person sees, a row a line, cut at `max` characters. A result that is out of date says so. */
  text(max: number, results?: Results): string {
    let out = '';
    for (const sheet of this.sheets) {
      if (sheet.hidden) continue;
      if (this.sheets.length > 1) out += `${sheet.name}\n`;
      const { rows } = sheet.size;
      for (let n = 1; n <= rows && out.length < max; n++) {
        const row = sheet.row(n);
        if (!row || row.width === 0) continue;
        const line: string[] = [];
        for (const cell of row.cells) {
          if (cell.c > row.width) continue;
          const result = cell.f === null ? undefined : results?.value(sheet.name, n, cell.c);
          const shown = this.shown(cell, result ?? cell);
          line[cell.c - 1] = (result?.stale ?? cell.mark === 'stale') ? `${shown} (out of date)`.trimStart() : shown;
        }
        out += `${Array.from(line, (t) => (t ?? '').replace(/[\t\r\n]+/g, ' ')).join('\t')}\n`;
      }
    }
    return out.slice(0, max);
  }

  /** The file as it is now. With nothing changed these are the bytes that were opened. */
  toBytes(results?: Results): Uint8Array {
    return this.origin.csv ? this.csvBytes(this.origin.csv) : this.xlsxBytes(results);
  }

  private csvBytes(file: CsvFile & { readonly closed: boolean }): Uint8Array {
    const sheet = this.sheets[0];
    if (!sheet || sheet.rows === this.origin.sheets.get(sheet.part)?.rows) return this.origin.bytes;
    const lines: string[] = [];
    let last = '';
    sheet.rows.each((row, n) => {
      if (lines.length > 0) lines.push(last || file.end);
      lines.push(row.write(n));
      last = row.open;
    });
    if (file.closed && lines.length > 0) lines.push(last || file.end);
    const bytes = writeCsv(file, lines.join(''));
    if (!bytes) throw new Error('a CSV cell holds a character its encoding has no place for');
    return bytes;
  }

  private xlsxBytes(results?: Results): Uint8Array {
    const { workbookPart, stylesText } = this.origin;
    const { stylesPart } = this;
    let { parts } = this;
    const texts: [string, string][] = [];
    for (const sheet of this.sheets) {
      const fresh = results ? withResults(sheet, results) : sheet;
      const before = this.origin.sheets.get(sheet.part);
      if (fresh.rows !== before?.rows || fresh.frame !== before.frame) texts.push([sheet.part, sheetText(fresh)]);
    }
    if (this.styles.text !== stylesText && stylesPart) texts.push([stylesPart, this.styles.text]);
    if (texts.length > 0) parts = parts.with(texts);
    if (this.reformed) parts = withoutCalcChain(parts, workbookPart);
    if (this.reformed || (results?.stale && texts.length > 0)) parts = parts.with([[workbookPart, askToCalculate(parts, workbookPart)]]);
    const changes = parts.changes();
    if (changes.size === 0) return this.origin.bytes;
    const patched = patchZip(this.origin.bytes, new Map([...changes].map(([name, text]) => [name, text === null ? null : Buffer.from(text, 'utf8')])));
    if (!patched) throw new Error('the workbook could not be written');
    return patched;
  }
}

function withResults(sheet: Sheet, results: Results): Sheet {
  const changes = new Map<number, Row>();
  const { codec } = sheet;
  if (!(codec instanceof XmlCells)) return sheet;
  sheet.rows.each((row, n) => {
    if (!row.formulas) return;
    let differs = false;
    const cells = row.cells.map((cell) => {
      const result = cell.f === null ? undefined : results.value(sheet.name, n, cell.c);
      if (!result || (result.k === cell.k && result.v === cell.v)) return cell;
      differs = true;
      return codec.withResult(cell, result.k, result.v);
    });
    if (differs) changes.set(n, new Row(codec, { at: row.at, raw: null, open: row.open, width: row.width, formulas: true, hidden: row.hidden, count: row.count }, cells).placed(n));
  });
  return changes.size > 0 ? sheet.with({ rows: sheet.rows.with(changes) }) : sheet;
}

/** A sheet's whole text. A shared formula that lost one of its cells is written out in the others. */
function sheetText(sheet: Sheet): string {
  const codec = sheet.codec as XmlCells;
  const left = new Map<number, number>();
  sheet.rows.each((row) => {
    if (row.formulas) for (const { group } of row.cells) if (group) left.set(group, (left.get(group) ?? 0) + 1);
  });
  const whole = (group: number) => left.get(group) === codec.groupSize(group);
  const mark = new RegExp(`<([^\\s/>:]+:)?sheetData/>`).exec(sheet.frame);
  const p = mark?.[1] ?? '';
  const at = mark?.index ?? sheet.frame.length;
  const out: string[] = [];
  let bottom = 0;
  let right = 0;
  sheet.rows.each((row, n) => {
    const broken = row.formulas && row.cells.some((cell) => cell.group && !whole(cell.group));
    const own = broken ? row.placed(n).with(row.placed(n).cells.map((cell) => (cell.group && !whole(cell.group) ? codec.withFormula(cell, cell.f ?? '') : cell))) : row;
    out.push(own.write(n));
    if (row.width > 0) bottom = n;
    right = Math.max(right, row.width);
  });
  const frame = `${sheet.frame.slice(0, at)}${out.length > 0 ? `<${p}sheetData>${out.join('')}</${p}sheetData>` : `<${p}sheetData/>`}${sheet.frame.slice(at + (mark?.[0].length ?? 0))}`;
  return withDimension(frame, sheet, bottom, right);
}

/** Widens the `<dimension>` hint when the cells went past it. */
function withDimension(text: string, sheet: Sheet, bottom: number, right: number): string {
  const node = child(sheet.root, 'dimension');
  const box = node && parseBox(attr(node.open, 'ref') ?? '');
  if (!node || !box || (bottom <= box.r2 && right <= box.c2)) return text;
  const ref = boxName({ ...box, r2: Math.max(box.r2, bottom), c2: Math.max(box.c2, right) });
  return text.slice(0, node.start) + withAttr(node.open, 'ref', ref) + text.slice(node.start + node.open.length);
}

/** Excel's list of formula cells: wrong once they changed, and made again by Excel when it is missing. */
function withoutCalcChain(parts: Parts, workbookPart: string): Parts {
  const chain = parts.relations(workbookPart).find((r) => r.type === 'calcChain');
  return chain ? parts.unrelate(workbookPart, (r) => r.id === chain.id).remove([chain.target]) : parts;
}

/**
 * `calcCompleted="0"` says that the saved results are real but may be out of date. A book opened
 * here again then still knows them from the zeros other programs leave in cells they never worked out.
 */
function askToCalculate(parts: Parts, workbookPart: string): string {
  const text = parts.text(workbookPart) ?? '';
  const root = parts.root(workbookPart);
  const edits = new XmlEdits(text);
  const node = child(root, 'calcPr');
  if (node) edits.open(node, withAttr(withAttr(node.open, 'calcCompleted', 0), 'fullCalcOnLoad', 1));
  else {
    const before = root?.children.findLast((n) => ['sheets', 'functionGroups', 'externalReferences', 'definedNames'].includes(n.name));
    const p = /^<([^\s/>:]+:)/.exec(root?.open ?? '')?.[1] ?? '';
    if (before) edits.replace(before.end, before.end, `<${p}calcPr calcCompleted="0" fullCalcOnLoad="1"/>`);
  }
  return edits.toString();
}

type Opened = { readonly ok: true; readonly book: Workbook } | { readonly ok: false; readonly problem: SheetProblem };
const no = (problem: SheetProblem): Opened => ({ ok: false, problem });

const OLE = Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]);

/** Opens the bytes of a file. Its name says only whether it is a CSV. */
export function openWorkbook(bytes: Uint8Array, name: string): Opened {
  if (bytes.byteLength > SHEET_FILE_BYTES_MAX) return no('too_large');
  const extension = /\.([a-z0-9]+)$/i.exec(name)?.[1]?.toLowerCase();
  if (extension === 'csv' || extension === 'tsv') return openCsv(bytes, extension, name);
  const buf = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  // An Office file with a password is an old-style container around the encrypted one; so is an .xls.
  if (buf.subarray(0, 8).equals(OLE)) return no(buf.includes(Buffer.from('EncryptedPackage', 'utf16le')) ? 'locked_file' : 'not_supported');
  const size = zipOpenSize(bytes);
  if (size === null) return no('unreadable');
  if (size > SHEET_OPEN_BYTES_MAX) return no('too_large');
  const files = readZip(bytes, SHEET_OPEN_BYTES_MAX);
  if (!files) return no('unreadable');
  const parts = Parts.of(files);
  const workbookPart = parts.relations('').find((r) => r.type === 'officeDocument')?.target;
  if (!workbookPart || !files.has(workbookPart)) return no(files.has('mimetype') ? 'not_supported' : 'unreadable');
  const root = parts.root(workbookPart);
  if (root?.name !== 'workbook') return no(/\.bin$/i.test(workbookPart) || root ? 'not_supported' : 'unreadable');
  return openXlsx(bytes, parts, workbookPart, files.has(vbaPart(parts, workbookPart)) ? 'xlsm' : 'xlsx');
}

const vbaPart = (parts: Parts, workbookPart: string): string => parts.relations(workbookPart).find((r) => r.type === 'vbaProject')?.target ?? '';

function openXlsx(bytes: Uint8Array, parts: Parts, workbookPart: string, kind: 'xlsx' | 'xlsm'): Opened {
  const relations = parts.relations(workbookPart);
  const partOf = (type: string) => relations.find((r) => r.type === type && !r.external)?.target;
  const stylesPart = partOf('styles') ?? null;
  const stylesText = stylesPart === null ? NEW_STYLES : (parts.text(stylesPart) ?? '');
  const styles = new Styles(stylesText);
  if (stylesPart !== null && !styles.ok) return no('unreadable');
  const stringsPart = partOf('sharedStrings');
  const stringsText = stringsPart === undefined ? '' : parts.text(stringsPart);
  if (stringsText === null || stringsText.includes('<!DOCTYPE')) return no('unreadable');
  let strings: string[] | undefined;
  const book = new Workbook({ kind, origin: { bytes, sheets: new Map(), workbookPart, stylesText, csv: null }, parts, sheets: [], styles, reformed: false });
  const names = book.nameSet;
  const sheets: Sheet[] = [];
  let cells = 0;
  for (const node of book.sheetNodes) {
    const name = attr(node.open, 'name') ?? '';
    const part = parts.related(workbookPart, node);
    const type = relations.find((r) => r.target === part)?.type;
    if (type !== 'worksheet' || part === undefined) continue;
    if (name.length < 1 || name.length > 31) return no('not_supported');
    const text = parts.text(part);
    if (text === null) return no('unreadable');
    const read = readSheet(text, SHEET_CELLS_MAX - cells, (p) => new XmlCells(p, () => (strings ??= readStrings(stringsText)), names, book.date1904));
    if (read === 'unreadable' || read === 'too_large') return no(read);
    cells += read.cells;
    sheets.push(new Sheet(read.codec, { id: sheets.length + 1, name, part, hidden: /hidden/i.test(attr(node.open, 'state') ?? ''), rows: read.rows, frame: read.frame, layout: {}, spills: read.spills }));
  }
  const seen = sheets.filter((s) => !s.hidden).length;
  if (seen === 0) return no('not_supported');
  if (seen > 255) return no('too_large');
  const origin: Origin = { bytes, sheets: new Map(sheets.map((s) => [s.part, s])), workbookPart, stylesText, csv: null };
  return { ok: true, book: new Workbook({ kind, origin, parts, sheets, styles, reformed: false }) };
}

function readStrings(text: string): string[] {
  const p = /<([^\s/>:?!]+:)?sst[\s>]/.exec(text)?.[1] ?? '';
  const out: string[] = [];
  const plain = plainXml(text);
  for (const m of plain.matchAll(new RegExp(`<${p}si(?:\\s[^>]*)?(?:/>|>([\\s\\S]*?)</${p}si>)`, 'g'))) out.push(richText(m[1] ?? '', p));
  return out;
}

/** The same XML without comments, and with `<![CDATA[...]]>` as ordinary text. */
const plainXml = (text: string): string => (text.includes('<!') ? text.replace(/<!--[\s\S]*?-->/g, '').replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, (_, inner: string) => escapeText(inner)) : text);

interface ReadSheet {
  readonly codec: XmlCells;
  readonly rows: RowTable;
  readonly frame: string;
  readonly spills: Sheet['spills'];
  readonly cells: number;
}

function readSheet(source: string, room: number, cellsFor: (p: string) => XmlCells): ReadSheet | 'unreadable' | 'too_large' {
  let text = plainXml(source);
  // A line break or tab may stand where nearly every writer puts one space.
  if (/<[^\s<>/]+[\t\r\n]/.test(text)) text = text.replace(/(<[^\s<>/]+)[\t\r\n]+/g, '$1 ');
  const start = /<([^\s/>:?!]+:)?sheetData(?:\s[^>]*)?\/?>/.exec(text);
  if (!start) return 'unreadable';
  const p = start[1] ?? '';
  const from = start.index + start[0].length;
  const empty = start[0].endsWith('/>');
  const close = `</${p}sheetData>`;
  const to = empty ? from : text.lastIndexOf(close);
  if (to < from) return 'unreadable';
  const frame = `${text.slice(0, start.index)}<${p}sheetData/>${text.slice(empty ? from : to + close.length)}`;
  const codec = cellsFor(p);
  const shared = /\st=["']shared["']/.test(text);
  const rowOpen = `<${p}row`;
  const rowClose = `</${p}row>`;
  const cellOpen = `<${p}c`;
  const formula = `<${p}f`;
  const rows: [number, Row][] = [];
  let last = 0;
  let cells = 0;
  for (let at = text.indexOf(rowOpen, from); at >= 0 && at < to; at = text.indexOf(rowOpen, at)) {
    const openEnd = text.indexOf('>', at) + 1;
    let open = text.slice(at, openEnd);
    const single = text[openEnd - 2] === '/';
    const end = single ? openEnd : text.indexOf(rowClose, openEnd) + rowClose.length;
    if (end < openEnd || end > to) return 'unreadable';
    const given = attr(open, 'r');
    const n = given === undefined ? last + 1 : Number(given);
    if (!(n > last && n <= SHEET_ROW_MAX)) return 'unreadable';
    last = n;
    if (given === undefined) open = withAttr(open, 'r', n);
    let lastCell = -1;
    const before = cells;
    for (let c = text.indexOf(cellOpen, openEnd); c >= 0 && c < end; ) {
      const next = text.indexOf('>', c) + 1;
      cells++;
      if (text[next - 2] !== '/' && text.charCodeAt(next + 1) !== 47) lastCell = c;
      c = text.indexOf(cellOpen, next);
    }
    if (cells > room) return 'too_large';
    const raw = given === undefined ? open + text.slice(openEnd, end) : text.slice(at, end);
    const ref = lastCell < 0 ? undefined : attr(text.slice(lastCell, text.indexOf('>', lastCell) + 1), 'r');
    const row = new Row(codec, {
      at: n,
      raw,
      open,
      width: ref ? colNumber(ref.replace(/\d+$/, '')) : 0,
      formulas: cells > before && raw.includes(formula),
      hidden: open.includes('hidden=') && isTrue(attr(open, 'hidden')),
      count: cells - before,
    });
    // Cells without an address are counted from the left, which takes reading them all.
    const own = lastCell >= 0 && !ref ? row.with(row.cells) : row;
    if (shared && own.formulas) void own.cells;
    rows.push([n, own]);
    at = end;
  }
  const sheet = { codec, rows: RowTable.of(rows), frame, spills: spillsOf(text, p), cells };
  return new Sheet(codec, { id: 0, name: '', part: '', hidden: false, layout: {}, ...sheet }).root?.name === 'worksheet' ? sheet : 'unreadable';
}

/** The cells of data tables, and of array formulas that fill more than one. */
function spillsOf(text: string, p: string): Sheet['spills'] {
  if (!/\st=["'](?:array|dataTable)["']/.test(text)) return [];
  return [...text.matchAll(new RegExp(`<${p}f\\s[^>]*>`, 'g'))].flatMap(([open]) => {
    const kind = attr(open, 't');
    const box = kind === 'array' || kind === 'dataTable' ? parseBox(attr(open, 'ref') ?? '') : null;
    return box && (kind === 'dataTable' || box.r1 !== box.r2 || box.c1 !== box.c2) ? [box] : [];
  });
}

/** The name a CSV's only sheet goes by: the file's own, without what Excel refuses in one. */
const csvSheetName = (name: string): string => name.replace(/\.[a-z0-9]+$/i, '').replace(/[[\]:*?/\\]/g, ' ').replace(/^'+|'+$/g, '').trim().slice(0, 31) || 'Sheet1';

function openCsv(bytes: Uint8Array, kind: 'csv' | 'tsv', name: string): Opened {
  const file = readCsv(bytes, kind);
  if (!file) return no('not_supported');
  if (file.lines.length > SHEET_ROW_MAX) return no('too_large');
  const codec = new CsvCells(file);
  let cells = 0;
  const rows = file.lines.map((line, i): [number, Row] => {
    const row = codec.row(line, i + 1);
    cells += row.count;
    return [i + 1, row];
  });
  if (cells > SHEET_CELLS_MAX) return no('too_large');
  const sheet = new Sheet(codec, { id: 1, name: csvSheetName(name), part: 'csv', hidden: false, rows: RowTable.of(rows), frame: '', layout: {}, spills: [] });
  const origin: Origin = {
    bytes,
    sheets: new Map([['csv', sheet]]),
    workbookPart: '',
    stylesText: '',
    csv: { ...file, lines: [], closed: file.lines.at(-1)?.end !== '' },
  };
  return { ok: true, book: new Workbook({ kind, origin, parts: Parts.of(new Map()), sheets: [sheet], styles: new Styles(''), reformed: false }) };
}
