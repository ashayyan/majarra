import type { BridgeChannel, BridgeRequests, MajarraBridge } from '../bridge';
import type { SheetOp } from '../featureRequests';
import type { SheetLine } from './lines';

/**
 * Spreadsheets over IPC. The book lives in main; the window holds its token and what to show of it.
 * Answers are checked and nothing here throws: a call that fails answers with why.
 */
export type { CellIn, SheetOp } from '../featureRequests';

const PROBLEMS = ['gone', 'outside', 'too_large', 'not_supported', 'locked_file', 'unreadable', 'canceled', 'changed', 'open_elsewhere', 'unwritable', 'busy', 'bad_op', 'sheet_locked'] as const;
export type SheetProblem = (typeof PROBLEMS)[number];
const LOCKS = ['pivot', 'comments', 'array_formula', 'table_columns', 'protected', 'unknown_part'] as const;
export type SheetLock = (typeof LOCKS)[number];
const NOTES = ['macros_kept', 'functions_kept', 'external_links', 'csv_no_formulas', 'encoding_1252'] as const;
export type SheetNote = (typeof NOTES)[number];
const MARKS = ['kept', 'stale', 'bot', 'clash'] as const;
export type SheetMark = (typeof MARKS)[number];
const KINDS = ['xlsx', 'xlsm', 'csv', 'tsv'] as const;

export interface SheetTab {
  name: string;
  rows: number;
  cols: number;
  frozenRows: number;
  frozenCols: number;
  /** Column number to width in pixels, only for columns that are not the default. */
  widths: Readonly<Record<string, number>>;
  hiddenRows: number;
  merges: readonly string[];
  lock: SheetLock | null;
}
export interface SheetClash {
  sheet: string;
  at: string;
  mine: string;
  theirs: string;
}
/** How the lines of one sheet moved in one version of the book. */
export interface SheetMoved {
  rev: number;
  sheet: string;
  /** By the person's own hand. */
  own: boolean;
  /** Null when it cannot be told line by line: the rows were put in order, or the sheet has another name or is gone. */
  lines: readonly SheetLine[] | null;
}
export interface SheetBook {
  token: string;
  name: string;
  kind: (typeof KINDS)[number];
  rev: number;
  tabs: readonly SheetTab[];
  dirty: boolean;
  savesAs: boolean;
  readOnly: boolean;
  draftKept: boolean;
  /** The person has an edit to take back, and one to make again. */
  undo: boolean;
  redo: boolean;
  /** The last times lines moved, the newest at the end. */
  moves: readonly SheetMoved[];
  clashes: readonly SheetClash[];
  notes: readonly SheetNote[];
}
/** t: as shown. k: number, text, boolean or error. f: its formula. v: what to edit when that is not t. m: a mark. b: bold. x: the word of its formula that keeps it from a result. */
export interface SheetCell {
  t: string;
  k: 'n' | 's' | 'b' | 'e';
  f?: string;
  v?: string;
  m?: SheetMark;
  b?: true;
  x?: StrangeWord;
}
/** like: what was probably meant. */
export interface StrangeWord {
  word: string;
  kind: 'function' | 'name' | 'excel';
  like?: string;
}
export type SheetCells = readonly (SheetCell | null)[];
export interface SheetRow {
  n: number;
  cells: SheetCells;
}
export interface SheetRefused {
  ok: false;
  problem: SheetProblem;
  lock?: SheetLock;
  /** What main says about it, in plain words. */
  detail?: string;
}
/** The rows a sort put in order, of a sheet that holds more. beside: cells next to them stayed. */
export interface SheetSorted {
  range: string;
  beside: boolean;
  /** What the list's first row was taken for, when it might be either. */
  first?: 'headings' | 'data';
}
export type SheetChanged = { ok: true; book: SheetBook; touched: number; sorted?: SheetSorted[] } | SheetRefused;
export type SheetFilter = BridgeRequests['sheets.view']['filters'][number];

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const count = (v: unknown): number => (typeof v === 'number' && Number.isInteger(v) && v >= 0 ? v : 0);
const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);

function readTab(v: unknown): SheetTab | null {
  if (!isRecord(v) || typeof v.name !== 'string') return null;
  const widths = Object.entries(isRecord(v.widths) ? v.widths : {}).filter((e): e is [string, number] => typeof e[1] === 'number');
  return {
    name: v.name,
    rows: count(v.rows),
    cols: count(v.cols),
    frozenRows: count(v.frozenRows),
    frozenCols: count(v.frozenCols),
    widths: Object.fromEntries(widths),
    hiddenRows: count(v.hiddenRows),
    merges: list(v.merges).filter((m) => typeof m === 'string'),
    lock: LOCKS.find((l) => l === v.lock) ?? null,
  };
}

function readLine(v: unknown): SheetLine | null {
  if (!isRecord(v) || (v.axis !== 'row' && v.axis !== 'col')) return null;
  if (v.op === 'move') return { op: 'move', axis: v.axis, from: count(v.from), count: count(v.count), to: count(v.to) };
  return v.op === 'insert' || v.op === 'delete' ? { op: v.op, axis: v.axis, at: count(v.at), count: count(v.count) } : null;
}

function readMoved(v: unknown): SheetMoved[] {
  if (!isRecord(v) || typeof v.sheet !== 'string') return [];
  const lines = Array.isArray(v.lines) ? v.lines.map(readLine).filter((l) => l !== null) : null;
  return [{ rev: count(v.rev), sheet: v.sheet, own: v.own === true, lines: lines?.length === list(v.lines).length ? lines : null }];
}

export function readBook(v: unknown): SheetBook | null {
  if (!isRecord(v) || typeof v.token !== 'string' || typeof v.name !== 'string') return null;
  const kind = KINDS.find((k) => k === v.kind);
  const tabs = list(v.tabs).map(readTab).filter((t) => t !== null);
  if (!kind || tabs.length === 0) return null;
  return {
    token: v.token,
    name: v.name,
    kind,
    rev: count(v.rev),
    tabs,
    dirty: v.dirty === true,
    savesAs: v.savesAs === true,
    readOnly: v.readOnly === true,
    draftKept: v.draftKept === true,
    undo: v.undo === true,
    redo: v.redo === true,
    moves: list(v.moves).flatMap(readMoved),
    clashes: list(v.clashes).flatMap((c) =>
      isRecord(c) && typeof c.sheet === 'string' && typeof c.at === 'string' ? [{ sheet: c.sheet, at: c.at, mine: String(c.mine ?? ''), theirs: String(c.theirs ?? '') }] : [],
    ),
    notes: NOTES.filter((n) => list(v.notes).includes(n)),
  };
}

function readWord(v: unknown): StrangeWord | null {
  if (!isRecord(v) || typeof v.word !== 'string' || (v.kind !== 'function' && v.kind !== 'name' && v.kind !== 'excel')) return null;
  return { word: v.word, kind: v.kind, ...(typeof v.like === 'string' && { like: v.like }) };
}

function readCell(v: unknown): SheetCell | null {
  if (!isRecord(v) || typeof v.t !== 'string') return null;
  const m = MARKS.find((x) => x === v.m);
  const x = readWord(v.x);
  return {
    t: v.t,
    k: v.k === 'n' || v.k === 'b' || v.k === 'e' ? v.k : 's',
    ...(typeof v.f === 'string' && { f: v.f }),
    ...(typeof v.v === 'string' && { v: v.v }),
    ...(m && { m }),
    ...(v.b === true && { b: true as const }),
    ...(x && { x }),
  };
}

function refused(v: unknown): SheetRefused {
  const r = isRecord(v) ? v : {};
  const lock = LOCKS.find((l) => l === r.lock);
  return { ok: false, problem: PROBLEMS.find((p) => p === r.problem) ?? 'unreadable', ...(lock && { lock }), ...(typeof r.detail === 'string' && { detail: r.detail }) };
}

/** What main answered; a call it refused has no such book, sheet or list any more. */
async function ask<C extends BridgeChannel>(bridge: MajarraBridge, channel: C, payload: BridgeRequests[C]): Promise<Record<string, unknown>> {
  let answer: unknown;
  try {
    answer = await bridge.invoke(channel, payload);
  } catch {
    return { ok: false, problem: 'unreadable' };
  }
  if (isRecord(answer) && answer.ok === true && isRecord(answer.data)) return answer.data;
  const code = isRecord(answer) && isRecord(answer.error) ? answer.error.code : null;
  return { ok: false, problem: code === 'NOT_FOUND' ? 'gone' : 'unreadable' };
}

function changed(d: Record<string, unknown>): SheetChanged {
  const book = d.ok === true ? readBook(d.book) : null;
  if (!book) return refused(d);
  const sorted = list(d.sorted).flatMap((s): SheetSorted[] => (isRecord(s) && typeof s.range === 'string' ? [{ range: s.range, beside: s.beside === true, ...((s.first === 'headings' || s.first === 'data') && { first: s.first }) }] : []));
  return { ok: true, book, touched: count(d.touched), ...(sorted.length > 0 && { sorted }) };
}

export const editSheet = async (bridge: MajarraBridge, token: string, base: number, ops: SheetOp[]) => changed(await ask(bridge, 'sheets.edit', { token, base, ops }));
export const undoSheet = async (bridge: MajarraBridge, token: string, what: { redo?: true; botBatch?: string } = {}) => changed(await ask(bridge, 'sheets.undo', { token, ...what }));
export const saveSheet = async (bridge: MajarraBridge, token: string, as = false) => changed(await ask(bridge, 'sheets.save', { token, ...(as && { as: true as const }) }));
export const resolveSheet = async (bridge: MajarraBridge, token: string, action: BridgeRequests['sheets.resolve']['action'], cells?: { sheet: string; at: string }[]) =>
  changed(await ask(bridge, 'sheets.resolve', { token, action, ...(cells && { cells }) }));

export const closeSheet = async (bridge: MajarraBridge, token: string): Promise<void> => void (await ask(bridge, 'sheets.close', { token }));

/** A new spreadsheet, open; null when it could not be made. */
export async function createSheet(bridge: MajarraBridge, threadId: string | null, name: string): Promise<SheetBook | null> {
  return readBook((await ask(bridge, 'sheets.create', { threadId, name })).book);
}

export type SheetPage = { ok: true; total: number; rows: SheetRow[] } | SheetRefused;

export async function sheetRows(bridge: MajarraBridge, at: BridgeRequests['sheets.rows']): Promise<SheetPage> {
  const d = await ask(bridge, 'sheets.rows', at);
  if (!Array.isArray(d.rows)) return refused(d);
  return { ok: true, total: count(d.total), rows: d.rows.flatMap((r) => (isRecord(r) ? [{ n: count(r.n), cells: list(r.cells).map(readCell) }] : [])) };
}

export type SheetFiltered = { ok: true; view: string | null; total: number } | SheetRefused;

/** Leaves only the rows that fit; no filters at all shows every row again. */
export async function filterSheet(bridge: MajarraBridge, token: string, sheet: string, filters: SheetFilter[]): Promise<SheetFiltered> {
  const d = await ask(bridge, 'sheets.view', { token, sheet, filters });
  if (typeof d.total !== 'number') return refused(d);
  return { ok: true, view: typeof d.view === 'string' ? d.view : null, total: count(d.total) };
}

export type SheetValues = { ok: true; values: { t: string; count: number }[]; more: boolean } | SheetRefused;

export async function sheetValues(bridge: MajarraBridge, token: string, sheet: string, col: number, find: string): Promise<SheetValues> {
  const d = await ask(bridge, 'sheets.values', { token, sheet, col, ...(find !== '' && { find }) });
  if (!Array.isArray(d.values)) return refused(d);
  return { ok: true, values: d.values.flatMap((v) => (isRecord(v) && typeof v.t === 'string' ? [{ t: v.t, count: count(v.count) }] : [])), more: d.more === true };
}

export type SheetFound = { ok: true; total: number; hit: { row: number; col: number; nth: number } | null } | SheetRefused;

/** The next cell that shows these words: `row` counts in the filtered list when there is one. */
export async function findInSheet(bridge: MajarraBridge, at: BridgeRequests['sheets.find']): Promise<SheetFound> {
  const d = await ask(bridge, 'sheets.find', at);
  if (typeof d.total !== 'number') return refused(d);
  const { hit } = d;
  return { ok: true, total: count(d.total), hit: isRecord(hit) ? { row: count(hit.row), col: count(hit.col), nth: count(hit.nth) } : null };
}

export type FilesChanged = { kind: 'library' } | { kind: 'book'; book: SheetBook; by: string | null; batch: string | null; touched: number };

/** What `files.changed` pushed, or null when it is not one of ours. */
export function readFilesChanged(v: unknown): FilesChanged | null {
  if (!isRecord(v)) return null;
  if (v.kind === 'library') return { kind: 'library' };
  const book = v.kind === 'book' ? readBook(v.book) : null;
  return book && { kind: 'book', book, by: typeof v.by === 'string' ? v.by : null, batch: typeof v.batch === 'string' ? v.batch : null, touched: count(v.touched) };
}
