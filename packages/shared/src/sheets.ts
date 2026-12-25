import { z } from 'zod';

export const SHEET_EXTENSIONS = ['xlsx', 'xlsm', 'csv', 'tsv'] as const;
export const SHEET_FILE_BYTES_MAX = 50 * 1024 * 1024;
export const SHEET_OPEN_BYTES_MAX = 300 * 1024 * 1024;
export const SHEET_CELLS_MAX = 1_000_000;
export const SHEET_PAGE_ROWS = 200;
export const SHEET_PAGE_COLS = 60;
export const SHEET_OPS_MAX = 100;
export const SHEET_SET_CELLS_MAX = 5_000;
export const SHEET_ROW_MAX = 1_048_576;
export const SHEET_COL_MAX = 16_384;

const sheet = z.string().min(1).max(31);
const count = z.number().int().min(1).max(1000);
const rowOrCol = z.number().int().min(1).max(SHEET_ROW_MAX);
const col = z.number().int().min(1).max(SHEET_COL_MAX);
export const cellAt = z.string().regex(/^[A-Z]{1,3}[1-9]\d{0,6}$/);
export const cellRange = z.string().regex(/^[A-Z]{1,3}[1-9]\d{0,6}(?::[A-Z]{1,3}[1-9]\d{0,6})?$/);
/** What goes in a cell. A string is always text; a formula is { f } without the equals sign. */
export const cellIn = z.union([z.string().max(32_767), z.number().finite(), z.boolean(), z.null(), z.strictObject({ f: z.string().min(1).max(8192) })]);
export type CellIn = z.output<typeof cellIn>;
export const CELL_FORMATS = ['general', 'number', 'money', 'percent', 'date', 'text'] as const;
const axis = z.enum(['row', 'col']);
export const sheetOpSchema = z.discriminatedUnion('op', [
  z.strictObject({ op: z.literal('set'), sheet, cells: z.array(z.strictObject({ at: cellAt, v: cellIn })).min(1).max(SHEET_SET_CELLS_MAX) }),
  z.strictObject({ op: z.literal('append'), sheet, rows: z.array(z.array(cellIn).max(SHEET_COL_MAX)).min(1).max(SHEET_SET_CELLS_MAX) }),
  z.strictObject({ op: z.literal('insert'), sheet, axis, at: rowOrCol, count }),
  z.strictObject({ op: z.literal('delete'), sheet, axis, at: rowOrCol, count }),
  z.strictObject({ op: z.literal('move'), sheet, axis, from: rowOrCol, count, to: rowOrCol }),
  // Sorts one list: the filled rows and columns around `row`, any row of it. Without a row the sheet may have only one with this column.
  // header: whether the list's first row holds its headings; firstRow: what the person says the first row of the sheet is. Without them the rows themselves tell.
  z.strictObject({ op: z.literal('sort'), sheet, col, row: rowOrCol.optional(), dir: z.enum(['asc', 'desc']), header: z.boolean().optional(), firstRow: z.enum(['headings', 'data']).optional() }),
  z.strictObject({ op: z.literal('fill'), sheet, from: cellRange, to: cellRange }),
  z.strictObject({ op: z.literal('format'), sheet, range: cellRange, format: z.enum(CELL_FORMATS).optional(), currency: z.string().regex(/^[A-Z]{3}$/).optional(), bold: z.boolean().optional() }),
  z.strictObject({ op: z.literal('width'), sheet, col, px: z.number().int().min(24).max(800) }),
  z.strictObject({ op: z.literal('addSheet'), name: sheet }),
  z.strictObject({ op: z.literal('renameSheet'), sheet, name: sheet }),
  z.strictObject({ op: z.literal('deleteSheet'), sheet }),
]);
export type SheetOp = z.output<typeof sheetOpSchema>;

/** Rows or columns of one sheet that came, went or changed places. */
export const sheetLineSchema = z.discriminatedUnion('op', [
  z.strictObject({ op: z.literal('insert'), axis, at: rowOrCol, count }),
  z.strictObject({ op: z.literal('delete'), axis, at: rowOrCol, count }),
  z.strictObject({ op: z.literal('move'), axis, from: rowOrCol, count, to: rowOrCol }),
]);
export type SheetLine = z.output<typeof sheetLineSchema>;
export const SHEET_MOVES_MAX = 20;
export const SHEET_MOVE_LINES_MAX = 100;

export const SHEET_PROBLEMS = ['gone', 'outside', 'too_large', 'not_supported', 'locked_file', 'unreadable', 'canceled', 'changed', 'open_elsewhere', 'unwritable', 'busy', 'bad_op', 'sheet_locked'] as const;
export const SHEET_LOCKS = ['pivot', 'comments', 'array_formula', 'table_columns', 'protected', 'unknown_part'] as const;
const n = z.number().int().min(0);
export const sheetTabSchema = z.strictObject({
  name: sheet, rows: n, cols: n, frozenRows: n, frozenCols: n,
  /** Column number to width in pixels, only for columns that are not the default. */
  widths: z.record(z.string().regex(/^\d{1,5}$/), z.number().int().min(0).max(800)),
  hiddenRows: n, merges: z.array(cellRange).max(5000), lock: z.enum(SHEET_LOCKS).nullable(),
});
const placed = z.strictObject({ sheet, at: cellAt });
export const sheetBookSchema = z.strictObject({
  token: z.uuid(), name: z.string().min(1).max(255), kind: z.enum(SHEET_EXTENSIONS), rev: n, tabs: z.array(sheetTabSchema).min(1).max(255),
  dirty: z.boolean(), savesAs: z.boolean(), readOnly: z.boolean(), draftKept: z.boolean(),
  /** The person has an edit to take back, and one to make again. */
  undo: z.boolean(), redo: z.boolean(),
  /**
   * How lines moved last, the newest at the end, so that what is chosen and typed stays with its cell.
   * own: by the person's own hand. lines: null when it cannot be told line by line.
   */
  moves: z.array(z.strictObject({ rev: n, sheet, own: z.boolean(), lines: z.array(sheetLineSchema).max(SHEET_MOVE_LINES_MAX).nullable() })).max(SHEET_MOVES_MAX),
  clashes: z.array(placed.extend({ mine: z.string().max(1000), theirs: z.string().max(1000) })).max(200),
  notes: z.array(z.enum(['macros_kept', 'functions_kept', 'external_links', 'csv_no_formulas', 'encoding_1252'])).max(5),
});
export type SheetBookView = z.output<typeof sheetBookSchema>;
/** The word of a formula that keeps it from a result: not known, or known to Excel alone. like: what was probably meant. */
export const strangeWordSchema = z.strictObject({ word: z.string().max(255), kind: z.enum(['function', 'name', 'excel']), like: z.string().max(255).optional() });
export type StrangeWord = z.output<typeof strangeWordSchema>;
/** t: as shown. k: number, text, boolean or error. f: its formula. v: what to edit when that is not t. m: a mark. x: a word it does not know. */
export const sheetCellSchema = z.strictObject({
  t: z.string().max(1000), k: z.enum(['n', 's', 'b', 'e']), f: z.string().max(8192).optional(), v: z.string().max(32_767).optional(),
  m: z.enum(['kept', 'stale', 'bot', 'clash']).optional(), b: z.literal(true).optional(), x: strangeWordSchema.optional(),
});
export type SheetCell = z.output<typeof sheetCellSchema>;

const token = z.uuid();
export const sheetRequestSchemas = {
  'sheets.create': z.strictObject({ threadId: z.uuid().nullable(), name: z.string().trim().min(1).max(200) }),
  'sheets.rows': z.strictObject({ token, sheet, view: z.uuid().nullable(), from: rowOrCol, count: z.number().int().min(1).max(SHEET_PAGE_ROWS), col, cols: z.number().int().min(1).max(SHEET_PAGE_COLS) }),
  'sheets.edit': z.strictObject({ token, base: n, ops: z.array(sheetOpSchema).min(1).max(SHEET_OPS_MAX) }),
  // The person's own last edit; botBatch takes back one change a bot made.
  'sheets.undo': z.strictObject({ token, redo: z.literal(true).optional(), botBatch: z.uuid().optional() }),
  'sheets.view': z.strictObject({ token, sheet, filters: z.array(z.strictObject({ col, values: z.array(z.string().max(1000)).max(500).optional(), text: z.string().max(200).optional(), min: z.number().finite().optional(), max: z.number().finite().optional() })).max(20) }),
  'sheets.values': z.strictObject({ token, sheet, col, find: z.string().max(200).optional() }),
  // Goes round one sheet, or its filtered list, for the next cell that shows these words. row counts in that list.
  'sheets.find': z.strictObject({ token, sheet, view: z.uuid().nullable(), find: z.string().min(1).max(200), row: rowOrCol, col, way: z.enum(['here', 'next', 'back']) }),
  'sheets.save': z.strictObject({ token, as: z.literal(true).optional() }),
  'sheets.resolve': z.strictObject({ token, action: z.enum(['mine', 'theirs', 'discard', 'original']), cells: z.array(placed).max(200).optional() }),
  'sheets.close': z.strictObject({ token }),
  // Every table in Majarra is saved through here: a chart's data, a reply's table, a board tile.
  'sheets.export': z.strictObject({ name: z.string().trim().min(1).max(200), columns: z.array(z.string().max(500)).min(1).max(200), rows: z.array(z.array(cellIn).max(200)).max(50_000), as: z.enum(['xlsx', 'csv']) }),
} as const;

const bad = z.strictObject({ ok: z.literal(false), problem: z.enum(SHEET_PROBLEMS), lock: z.enum(SHEET_LOCKS).optional(), detail: z.string().max(300).optional() });
/** The rows a sort put in order, when the sheet holds more than them. beside: cells next to them stayed where they were. first: what the list's first row was taken for, when it might be either. */
export const sheetSortedSchema = z.strictObject({ range: cellRange, beside: z.boolean(), first: z.enum(['headings', 'data']).optional() });
export type SheetSorted = z.output<typeof sheetSortedSchema>;
const edited = z.union([z.strictObject({ ok: z.literal(true), book: sheetBookSchema, touched: n, sorted: z.array(sheetSortedSchema).max(SHEET_OPS_MAX).optional() }), bad]);
export const sheetResponseSchemas = {
  'sheets.create': z.strictObject({ book: sheetBookSchema }),
  'sheets.rows': z.strictObject({ rev: n, total: n, rows: z.array(z.strictObject({ n: rowOrCol, cells: z.array(sheetCellSchema.nullable()).max(SHEET_PAGE_COLS) })).max(SHEET_PAGE_ROWS) }),
  'sheets.edit': edited,
  'sheets.undo': edited,
  'sheets.view': z.strictObject({ view: z.uuid().nullable(), total: n }),
  'sheets.values': z.strictObject({ values: z.array(z.strictObject({ t: z.string().max(1000), count: n })).max(500), more: z.boolean() }),
  'sheets.find': z.strictObject({ total: n, hit: z.strictObject({ row: rowOrCol, col, nth: z.number().int().min(1) }).nullable() }),
  'sheets.save': z.union([z.strictObject({ ok: z.literal(true), book: sheetBookSchema }), bad]),
  'sheets.resolve': edited,
  'sheets.close': z.strictObject({ closed: z.literal(true) }),
  'sheets.export': z.union([z.strictObject({ ok: z.literal(true), libraryId: z.uuid() }), bad]),
} as const;
export type SheetChannel = keyof typeof sheetRequestSchemas;
export type SheetResponses = { [K in SheetChannel]: z.output<(typeof sheetResponseSchemas)[K]> };

export const filesChangedPayloadSchema = z.discriminatedUnion('kind', [
  /** by: the bot whose change it was, null for the person or another program; batch: for sheets.undo. */
  z.strictObject({ kind: z.literal('book'), token, book: sheetBookSchema, by: z.uuid().nullable(), batch: z.uuid().nullable(), touched: n }),
  z.strictObject({ kind: z.literal('library') }),
]);
export type FilesChangedPayload = z.output<typeof filesChangedPayloadSchema>;
export function parseFilesChangedPayload(payload: unknown): { ok: true; payload: FilesChangedPayload } | { ok: false; issues: { path: string; code: string }[] } {
  const r = filesChangedPayloadSchema.safeParse(payload);
  return r.success ? { ok: true, payload: r.data } : { ok: false, issues: r.error.issues.map((i) => ({ path: i.path.join('.'), code: i.code })) };
}
