import { SHEET_COL_MAX, SHEET_ROW_MAX, type SheetOp } from '@majarra/shared';
import { type Area, sameName } from './address.js';
import { badOp, type Changed, changed, locked, mapFormulas, type Refused, type SheetLock, sheetNameProblem, type ValueOf } from './change.js';
import { XmlCells } from './cell-xml.js';
import { type Cell, type CellCodec, type Row, RowTable } from './grid.js';
import type { Parts } from './parts.js';
import { type LineShift, type Shift, shiftLine } from './refs.js';
import type { Sheet } from './sheet.js';
import { FormulaShift, Impossible, keepsColumns, namesSheet, renameSource, shiftChart, shiftDrawing, shiftFrame, shiftTable, strangers, Unknown, writeNames } from './shift-xml.js';
import { sortRows } from './sort.js';
import { tablesOf } from './tables.js';
import type { Workbook } from './workbook.js';
import { attr, child, childrenOf, isTrue, withAttr, XmlEdits } from './xml.js';

/** Inserts, deletes, moves and sorts lines, and renames and removes sheets, with every reference kept right. */

export type StructureOp = Extract<SheetOp, { op: 'insert' | 'delete' | 'move' | 'sort' | 'renameSheet' | 'deleteSheet' }>;

export function applyStructure(book: Workbook, sheet: Sheet, op: StructureOp, values?: ValueOf): Changed | Refused {
  if (op.op === 'renameSheet' || op.op === 'deleteSheet') {
    if (book.csv) return badOp('A CSV file is one sheet, named after the file.');
    if (isTrue(attr(child(book.workbookRoot, 'workbookProtection')?.open ?? '', 'lockStructure'))) return locked('protected');
  }
  try {
    switch (op.op) {
      case 'sort':
        return sorted(book, sheet, op, values);
      case 'renameSheet':
        return rename(book, sheet, op.name);
      case 'deleteSheet':
        return drop(book, sheet);
      case 'move':
        return moveLines(book, sheet, { kind: 'move', sheet: sheet.name, axis: op.axis, from: op.from, count: op.count, to: op.to });
      default:
        return moveLines(book, sheet, { kind: op.op, sheet: sheet.name, axis: op.axis, at: op.at, count: op.count });
    }
  } catch (err) {
    if (err instanceof Unknown) return locked('unknown_part');
    if (err instanceof Impossible) return badOp(err.message);
    throw err;
  }
}

const known = new WeakMap<Parts, Map<string, { readonly frames: readonly string[]; readonly lock: SheetLock | null }>>();

/** Why the rows and columns of a sheet cannot move, or null when they can. */
export function lockOf(book: Workbook, sheet: Sheet): SheetLock | null {
  if (book.csv) return null;
  let locks = known.get(book.parts);
  if (!locks) known.set(book.parts, (locks = new Map()));
  const frames = book.sheets.map((s) => s.frame);
  const before = locks.get(sheet.part);
  if (before && before.frames.length === frames.length && before.frames.every((f, i) => f === frames[i])) return before.lock;
  const lock = findLock(book, sheet);
  locks.set(sheet.part, { frames, lock });
  return lock;
}

function findLock(book: Workbook, sheet: Sheet): SheetLock | null {
  const { parts } = book;
  const { root } = sheet;
  if (!root) return 'unknown_part';
  if (isTrue(attr(child(root, 'sheetProtection')?.open ?? '', 'sheet'))) return 'protected';
  const relations = parts.relations(sheet.part);
  const has = (type: RegExp) => relations.some((r) => type.test(r.type));
  if (has(/^pivotTable$/) || pivotSource(book, sheet)) return 'pivot';
  if (has(/^(?:comments|threadedComment)$/)) return 'comments';
  if (sheet.spills.length > 0) return 'array_formula';
  if (child(root, 'legacyDrawing') || strangers(root).length > 0) return 'unknown_part';
  const elsewhere = book.sheets.some((other) => other.id !== sheet.id && other.root && strangers(other.root).some((n) => namesSheet(other.frame.slice(n.start, n.end), sheet.name)));
  return elsewhere || partNames(book, sheet.name) ? 'unknown_part' : null;
}

/** Whether a pivot table somewhere takes its data from this sheet's cells. */
function pivotSource(book: Workbook, sheet: Sheet): boolean {
  return book.parts.names().some((name) => {
    if (!/\/pivotCacheDefinition[^/]*\.xml$/.test(name)) return false;
    const source = child(child(book.parts.root(name), 'cacheSource'), 'worksheetSource');
    return source !== undefined && sameName(attr(source.open, 'sheet') ?? '', sheet.name);
  });
}

/** Parts whose formulas are followed, or whose words only look like one. */
const READ = /^(?:\[Content_Types\]\.xml|docProps\/.*|.*\.rels|.*\/(?:theme|externalLinks|pivotCache|pivotTables|persons|threadedComments|media)\/.*|.*\/(?:sharedStrings|styles|calcChain|metadata|comments[^/]*)\.xml)$/;

/** Whether a part this file does not follow says something about the sheet. */
function partNames(book: Workbook, sheet: string): boolean {
  const { parts } = book;
  const followed = new Set([book.origin.workbookPart, ...book.sheets.flatMap((s) => [s.part, ...tablesOf(parts, s.part).map((t) => t.part)])]);
  return parts.names().some((name) => {
    if (!/\.(?:xml|vml)$/i.test(name) || READ.test(name) || followed.has(name) || kindOf(parts, name)) return false;
    return namesSheet(parts.text(name) ?? '', sheet);
  });
}

/** Charts and drawings, which are followed. */
function kindOf(parts: Parts, name: string): 'chart' | 'drawing' | null {
  if (!/\/(?:charts|drawings)\/[^/]*\.xml$/.test(name)) return null;
  const root = parts.root(name)?.name;
  return root === 'chartSpace' ? 'chart' : root === 'wsDr' || root === 'userShapes' ? 'drawing' : null;
}

/** Everything outside the cells after a change: names, charts, tables and the other parts of every sheet. */
function follow(book: Workbook, sheet: Sheet, fx: FormulaShift): Workbook {
  const { change } = fx;
  const { workbookPart } = book.origin;
  let { parts } = book;
  const texts: [string, string][] = [];
  const edit = (name: string, next: string) => {
    if (next !== parts.text(name)) texts.push([name, next]);
  };
  const drawn = new Set(parts.relations(sheet.part).flatMap((r) => (r.type === 'drawing' ? [r.target] : [])));
  for (const name of parts.names()) {
    const kind = kindOf(parts, name);
    const root = kind || /\/pivotCacheDefinition[^/]*\.xml$/.test(name) ? parts.root(name) : null;
    if (!root) continue;
    const text = parts.text(name) ?? '';
    edit(name, kind === 'chart' ? shiftChart(text, root, fx) : kind === 'drawing' ? shiftDrawing(text, root, fx, drawn.has(name)) : renameSource(text, root, change));
  }
  for (const s of book.sheets) for (const table of tablesOf(parts, s.part)) edit(table.part, shiftTable(parts.text(table.part) ?? '', table.root, s.name, fx));
  if (book.workbookRoot) edit(workbookPart, writeNames(parts.text(workbookPart) ?? '', book.workbookRoot, book.names.map((name) => fx.ofName(name.formula, name.sheet))));
  parts = parts.with(texts);
  for (const s of book.sheets) parts = parts.relink(s.part, (place) => fx.of(place, s.name));
  const sheets = book.sheets.map((s) => {
    const frame = s.root ? shiftFrame(s.frame, s.root, s.name, fx) : s.frame;
    return frame === s.frame ? s : s.with({ frame });
  });
  return book.with({ parts, sheets });
}

const order = (book: Workbook): string[] => book.sheetNodes.map((n) => attr(n.open, 'name') ?? '');
const hasFormulas = (book: Workbook): boolean => {
  let found = false;
  for (const sheet of book.sheets) sheet.rows.each((row) => (found ||= row.formulas));
  return found;
};

function moveLines(book: Workbook, sheet: Sheet, change: LineShift): Changed | Refused {
  const max = change.axis === 'row' ? SHEET_ROW_MAX : SHEET_COL_MAX;
  const last = change.kind === 'move' ? Math.max(change.from + change.count - 1, change.to - 1) : change.at + change.count - 1;
  if (last > max) return badOp('That is past the end of a sheet.');
  if (change.kind === 'move' && change.to >= change.from && change.to <= change.from + change.count) return changed(book, []);
  const lock = lockOf(book, sheet);
  if (lock) return locked(lock);
  if (tablesOf(book.parts, sheet.part).some((t) => !keepsColumns(t.box, change))) return locked('table_columns');
  const { rows, cols } = sheet.size;
  const used = change.axis === 'row' ? rows : cols;
  if (change.kind === 'insert' && change.at <= used && used + change.count > max) return badOp('The sheet has no room for that many more.');
  const fx = new FormulaShift(change, book.nameSet, order(book));
  const followed = follow(book, sheet, fx);
  const sheets = followed.sheets.map((s) => {
    const own = s.id === sheet.id;
    const shifted = mapFormulas(s, (f) => fx.of(f, s.name), own);
    if (!own) return shifted === s.rows ? s : s.with({ rows: shifted });
    const loose = s.with({ rows: shifted });
    return loose.with({ rows: change.axis === 'row' ? moveRows(loose, change) : moveColumns(loose, change), layout: {} });
  });
  const next = followed.with({ sheets, reformed: book.reformed || hasFormulas(book) });
  return changed(next, change.kind === 'delete' ? [] : [placeOf(change, rows, cols)]);
}

/** The lines that are new, or that stand somewhere else because they were moved. */
function placeOf(change: Exclude<LineShift, { kind: 'delete' }>, rows: number, cols: number): Area {
  const from = change.kind === 'insert' ? change.at : change.to > change.from ? change.to - change.count : change.to;
  const to = from + change.count - 1;
  return change.axis === 'row' ? { sheet: change.sheet, r1: from, r2: to, c1: 1, c2: Math.max(1, cols) } : { sheet: change.sheet, r1: 1, r2: Math.max(1, rows), c1: from, c2: to };
}

function moveRows(sheet: Sheet, change: LineShift): RowTable {
  const rows: [number, Row][] = [];
  sheet.rows.each((row, n) => {
    const to = shiftLine(n, change);
    if (to !== null) rows.push([to, row]);
  });
  if (change.kind === 'insert' && change.at <= sheet.rows.last) {
    const like = sheet.row(change.at) ?? sheet.row(change.at - 1);
    const cells = like ? blanks(sheet.codec, change.at, like.cells) : [];
    const open = sheet.frame && like ? ['hidden', 'collapsed'].reduce((tag, name) => withAttr(tag, name, null), like.open.replace(/\s*\/>$/, '>')) : '';
    // One empty row stands in every new place; it is written for each when the file is saved.
    if (cells.length > 0 || !sheet.frame) {
      const row = sheet.codec.blank(change.at).with(cells, open || (like?.open ?? ''));
      for (let n = change.at; n < change.at + change.count; n++) rows.push([n, row]);
    }
  }
  return RowTable.of(rows);
}

/** Empty cells that look like these. In a CSV every line has as many fields as the ones around it. */
const blanks = (codec: CellCodec, r: number, like: readonly Cell[]): Cell[] => (codec instanceof XmlCells ? like.filter((cell) => cell.s !== 0) : like).map((cell) => codec.make(r, cell.c, cell.s, null, undefined));

function moveColumns(sheet: Sheet, change: LineShift): RowTable {
  const { codec } = sheet;
  const rows: [number, Row][] = [];
  const beside = change.kind === 'insert' && change.at > sheet.size.cols ? change.at - 1 : change.kind === 'insert' ? change.at : 0;
  sheet.rows.each((row, n) => {
    const cells = row.cells.flatMap((cell) => {
      const to = shiftLine(cell.c, change);
      return to === null ? [] : [to === cell.c ? cell : codec.place(cell, row.at, to)];
    });
    const like = beside > 0 && sheet.frame ? row.cell(beside) : undefined;
    if (like && like.s !== 0 && change.kind === 'insert') for (let i = 0; i < change.count; i++) cells.push(codec.make(row.at, change.at + i, like.s, null, undefined));
    const same = cells.length === row.cells.length && cells.every((cell, i) => cell === row.cells[i]);
    rows.push([n, same ? row : row.with(cells.sort((a, b) => a.c - b.c))]);
  });
  return RowTable.of(rows);
}

function sorted(book: Workbook, sheet: Sheet, op: Extract<SheetOp, { op: 'sort' }>, values?: ValueOf): Changed | Refused {
  const lock = lockOf(book, sheet);
  if (lock) return locked(lock);
  const { book: next, area, sorted: rows } = sortRows(book, sheet, op, values);
  const made = area ? changed(next.with({ reformed: book.reformed || hasFormulas(book) }), [area]) : changed(book, []);
  return made.ok && rows ? { ...made, sorted: rows } : made;
}

function rename(book: Workbook, sheet: Sheet, name: string): Changed | Refused {
  if (name === sheet.name) return changed(book, []);
  const problem = sheetNameProblem(name, order(book).filter((other) => !sameName(other, sheet.name)));
  if (problem) return badOp(problem);
  if (partNames(book, sheet.name)) return locked('unknown_part');
  if (book.sheets.some((s) => s.root && strangers(s.root).some((n) => namesSheet(s.frame.slice(n.start, n.end), sheet.name)))) return locked('unknown_part');
  const change: Shift = { kind: 'rename', sheet: sheet.name, name };
  const next = refer(book, sheet, new FormulaShift(change, book.nameSet, order(book)));
  const { workbookPart } = book.origin;
  const node = childrenOf(child(next.workbookRoot, 'sheets'), 'sheet').find((n) => sameName(attr(n.open, 'name') ?? '', sheet.name));
  if (!node) throw new Unknown();
  const edits = new XmlEdits(next.parts.text(workbookPart) ?? '');
  edits.open(node, withAttr(node.open, 'name', name));
  const sheets = next.sheets.map((s) => (s.id === sheet.id ? s.with({ name }) : s));
  return changed(next.with({ sheets, parts: next.parts.with([[workbookPart, edits.toString()]]) }), []);
}

/** The workbook with every mention of a sheet changed, in cells and everywhere else. */
function refer(book: Workbook, sheet: Sheet, fx: FormulaShift): Workbook {
  const followed = follow(book, sheet, fx);
  let formulas = false;
  const sheets = followed.sheets.map((s) => {
    const rows = mapFormulas(s, (f) => fx.of(f, s.name));
    if (rows === s.rows) return s;
    formulas = true;
    return s.with({ rows });
  });
  return followed.with({ sheets, reformed: book.reformed || formulas });
}

function drop(book: Workbook, sheet: Sheet): Changed | Refused {
  if (book.sheets.filter((s) => !s.hidden && s.id !== sheet.id).length === 0) return badOp('A file keeps at least one sheet.');
  const relations = book.parts.relations(sheet.part);
  if (relations.some((r) => r.type === 'pivotTable') || pivotSource(book, sheet)) return locked('pivot');
  const names = order(book);
  const at = names.findIndex((name) => sameName(name, sheet.name));
  const tables = new Set(tablesOf(book.parts, sheet.part).map((t) => t.name.toLowerCase()));
  const rest = book.with({ sheets: book.sheets.filter((s) => s.id !== sheet.id) });
  if (partNames(book, sheet.name)) return locked('unknown_part');
  const next = refer(rest, sheet, new FormulaShift({ kind: 'drop', sheet: sheet.name }, book.nameSet, names, tables));
  const { workbookPart } = book.origin;
  const root = next.workbookRoot;
  const node = childrenOf(child(root, 'sheets'), 'sheet')[at];
  if (!root || !node) throw new Unknown();
  const edits = new XmlEdits(next.parts.text(workbookPart) ?? '');
  edits.remove(node);
  for (const view of childrenOf(child(root, 'bookViews'), 'workbookView')) {
    // The tab that was open, and the first one in sight, are counted from 0.
    const open = ['activeTab', 'firstSheet'].reduce((tag, name) => {
      const n = Number(attr(tag, name) ?? 0);
      return n > at || (n === at && n === names.length - 1) ? withAttr(tag, name, n - 1) : tag;
    }, view.open);
    edits.open(view, open);
  }
  const definitions = child(root, 'definedNames');
  const local = childrenOf(definitions, 'definedName').filter((n) => attr(n.open, 'localSheetId') !== undefined);
  const gone = local.filter((n) => Number(attr(n.open, 'localSheetId')) === at);
  if (definitions && gone.length === definitions.children.length) edits.remove(definitions);
  else {
    for (const n of gone) edits.remove(n);
    for (const n of local) if (Number(attr(n.open, 'localSheetId')) > at) edits.open(n, withAttr(n.open, 'localSheetId', Number(attr(n.open, 'localSheetId')) - 1));
  }
  const before = next.parts.reachable();
  const cut = next.parts.with([[workbookPart, edits.toString()]]).unrelate(workbookPart, (r) => r.target === sheet.part);
  const after = cut.reachable();
  return changed(next.with({ parts: cut.remove([...before].filter((name) => !after.has(name))), reformed: true }), []);
}
