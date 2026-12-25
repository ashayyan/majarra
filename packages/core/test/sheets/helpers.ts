import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { CellIn, SheetOp } from '@majarra/shared';
import { applyOp, cellName, openWorkbook, parseCell, readZip, SheetBook, type ValueOf, type Workbook, writeZip } from '../../src/index.js';
import { IronCalc } from '../../src/sheets/calc.js';

const FIXTURES = path.join(import.meta.dirname, '../fixtures/sheets');
export const fixtureNames = readdirSync(FIXTURES).filter((n) => /\.xls[xm]$/.test(n));
export const bytesOf = (name: string): Buffer => readFileSync(path.join(FIXTURES, name));
export const partsOf = (bytes: Uint8Array): Map<string, Buffer> => readZip(bytes, 400_000_000) ?? new Map<string, Buffer>();
export const partText = (book: Workbook, name: string): string => partsOf(book.toBytes()).get(name)?.toString() ?? '';

export function open(bytes: Uint8Array, name = 'book.xlsx'): Workbook {
  const opened = openWorkbook(bytes, name);
  if (!opened.ok) throw new Error(opened.problem);
  return opened.book;
}
export const fixture = (name: string): Workbook => open(bytesOf(name), name);

export function apply(book: Workbook, op: SheetOp, values?: ValueOf): Workbook {
  const applied = applyOp(book, op, values);
  if (!applied.ok) throw new Error(`${applied.problem} ${applied.lock ?? ''}: ${applied.detail ?? ''}`);
  return applied.book;
}
export const set = (sheet: string, cells: Record<string, CellIn>): SheetOp => ({ op: 'set', sheet, cells: Object.entries(cells).map(([at, v]) => ({ at, v })) });
export function cell(book: Workbook, sheet: string, at: string) {
  const { r, c } = parseCell(at) ?? { r: 0, c: 0 };
  return book.cell(sheet, r, c);
}
export const shown = (book: Workbook, sheet: string, at: string): string => {
  const found = cell(book, sheet, at);
  return found ? book.shown(found) : '';
};

/** A small workbook written by hand, so that each case holds just what it needs. */
export function hand(sheet: string, more: { workbook?: string; parts?: Record<string, string>; rels?: string } = {}): Buffer {
  const parts: Record<string, string> = {
    '[Content_Types].xml':
      '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/></Types>',
    '_rels/.rels': '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>',
    'xl/workbook.xml': more.workbook ?? '<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="One" sheetId="1" r:id="rId1"/></sheets></workbook>',
    'xl/_rels/workbook.xml.rels': `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/>${more.rels ?? ''}</Relationships>`,
    'xl/worksheets/sheet1.xml': sheet,
    ...more.parts,
  };
  return writeZip(Object.entries(parts).map(([name, data]) => ({ name, data: Buffer.from(data) })));
}
export const NS = 'xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"';
export const rows = (data: string, after = ''): string => `<worksheet ${NS}><sheetData>${data}</sheetData>${after}</worksheet>`;

/** One sheet, written as lines of cells: a text that starts with = is a formula. */
export const made = (table: readonly (readonly (string | number | null)[])[], more: Parameters<typeof hand>[1] = {}, after = ''): Workbook =>
  open(
    hand(
      rows(
        table
          .map((line, r) => {
            const cells = line.map((v, c) => {
              const at = cellName(r + 1, c + 1);
              if (v === null) return '';
              if (typeof v === 'number') return `<c r="${at}"><v>${String(v)}</v></c>`;
              return v.startsWith('=') ? `<c r="${at}"><f>${v.slice(1).replaceAll('<', '&lt;')}</f></c>` : `<c r="${at}" t="inlineStr"><is><t>${v}</t></is></c>`;
            });
            return `<row r="${String(r + 1)}">${cells.join('')}</row>`;
          })
          .join(''),
        after,
      ),
      more,
    ),
  );

export const SOFFICE = ['/usr/bin/soffice', '/usr/local/bin/soffice'].find((p) => existsSync(p));
/** Has LibreOffice work every formula out, where it would show the results a file came with. */
const RECALCULATE = `<?xml version="1.0" encoding="UTF-8"?>
<oor:items xmlns:oor="http://openoffice.org/2001/registry" xmlns:xs="http://www.w3.org/2001/XMLSchema" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"><item oor:path="/org.openoffice.Office.Calc/Formula/Load"><prop oor:name="OOXMLRecalcMode" oor:op="fuse"><value>0</value></prop></item></oor:items>`;
/** A sheet, counted from 1, as LibreOffice shows it. */
export function libreOffice(bytes: Uint8Array, extension: string, sheet = 1): string[][] {
  const dir = mkdtempSync(path.join(tmpdir(), 'majarra-sheet-'));
  try {
    mkdirSync(path.join(dir, 'profile/user'), { recursive: true });
    writeFileSync(path.join(dir, 'profile/user/registrymodifications.xcu'), RECALCULATE);
    writeFileSync(path.join(dir, `book.${extension}`), bytes);
    const filter = `csv:Text - txt - csv (StarCalc):9,34,76,1,,0,false,true,true,false,false,${String(sheet)}`;
    execFileSync(SOFFICE ?? '', [`-env:UserInstallation=file://${dir}/profile`, '--headless', '--convert-to', filter, '--outdir', dir, path.join(dir, `book.${extension}`)], { stdio: 'ignore' });
    const out = readdirSync(dir).find((n) => n.endsWith('.csv')) ?? '';
    return readFileSync(path.join(dir, out), 'utf8').split('\n').map((l) => l.split('\t'));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

/** Numbers that look random and are the same in every run. */
export function seeded(seed: number): (below: number) => number {
  let a = seed;
  return (below) => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return Math.floor((((t ^ (t >>> 14)) >>> 0) / 4_294_967_296) * below);
  };
}

export const WASM = readFileSync(path.join(import.meta.dirname, '../../node_modules/@ironcalc/wasm/wasm_bg.wasm'));
export const calculator = (): IronCalc => new IronCalc(WASM);

export function sheetBook(bytes: Uint8Array, name = 'book.xlsx'): SheetBook {
  const opened = SheetBook.open(bytes, name, calculator);
  if (!opened.ok) throw new Error(opened.problem);
  return opened.book;
}
export function cellAt(book: SheetBook, sheet: string, at: string, view: string | null = null) {
  const { r, c } = parseCell(at) ?? { r: 0, c: 0 };
  return book.rows({ sheet, view, from: r, count: 1, col: c, cols: 1 })?.rows[0]?.cells[0] ?? null;
}
export const shownAt = (book: SheetBook, sheet: string, at: string): string => cellAt(book, sheet, at)?.t ?? '';
