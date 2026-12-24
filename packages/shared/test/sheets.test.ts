import { describe, expect, it } from 'vitest';
import { cellIn, parseFilesChangedPayload, sheetBookSchema, sheetOpSchema, sheetRequestSchemas, sheetResponseSchemas } from '../src/sheets.js';
import { ID, checkChannels, checkPush } from './channel-table.js';

const tab = { name: 'Sheet1', rows: 10, cols: 4, frozenRows: 1, frozenCols: 0, widths: { '2': 120 }, hiddenRows: 0, merges: ['A1:B1'], lock: null };
const book = { token: ID, name: 'budget.xlsx', kind: 'xlsx', rev: 2, tabs: [tab], dirty: true, savesAs: false, readOnly: false, draftKept: false, undo: true, redo: false, moves: [{ rev: 2, sheet: 'Sheet1', own: false, lines: [{ op: 'insert', axis: 'row', at: 2, count: 1 }] }], clashes: [], notes: [] };
const op = { op: 'set', sheet: 'Sheet1', cells: [{ at: 'B2', v: 12 }] };

describe('sheet requests', () => {
  checkChannels(sheetRequestSchemas, {
    'sheets.create': { good: { threadId: null, name: 'Budget' }, bad: { threadId: null, name: ' ' } },
    'sheets.rows': { good: { token: ID, sheet: 'Sheet1', view: null, from: 1, count: 200, col: 1, cols: 60 }, bad: { token: ID, sheet: 'Sheet1', view: null, from: 1, count: 201, col: 1, cols: 60 } },
    'sheets.edit': { good: { token: ID, base: 2, ops: [op] }, bad: { token: ID, base: 2, ops: [] } },
    'sheets.undo': { good: { token: ID, botBatch: ID }, bad: { token: ID, redo: false } },
    'sheets.view': { good: { token: ID, sheet: 'Sheet1', filters: [{ col: 1, text: 'rent' }] }, bad: { token: ID, sheet: 'Sheet1', filters: [{ text: 'rent' }] } },
    'sheets.values': { good: { token: ID, sheet: 'Sheet1', col: 2 }, bad: { token: ID, sheet: 'Sheet1', col: 0 } },
    'sheets.find': { good: { token: ID, sheet: 'Sheet1', view: null, find: 'rent', row: 1, col: 1, way: 'next' }, bad: { token: ID, sheet: 'Sheet1', view: null, find: '', row: 1, col: 1, way: 'next' } },
    'sheets.save': { good: { token: ID, as: true }, bad: { token: ID, path: 'C:\\a.xlsx' } },
    'sheets.resolve': { good: { token: ID, action: 'mine', cells: [{ sheet: 'Sheet1', at: 'A1' }] }, bad: { token: ID, action: 'both' } },
    'sheets.close': { good: { token: ID }, bad: { token: 'x' } },
    'sheets.export': { good: { name: 'Sales', columns: ['Month'], rows: [['May'], [4], [null]], as: 'csv' }, bad: { name: 'Sales', columns: [], rows: [], as: 'csv' } },
  });
});

describe('a change to a sheet', () => {
  it('keeps text as text and takes a formula only as a formula', () => {
    expect(cellIn.safeParse('=1+1').success).toBe(true);
    expect(cellIn.safeParse({ f: 'SUM(A1:A9)' }).success).toBe(true);
    expect(cellIn.safeParse(Number.POSITIVE_INFINITY).success).toBe(false);
    expect(cellIn.safeParse({ f: '' }).success).toBe(false);
  });

  it('names real cells and known steps only', () => {
    expect(sheetOpSchema.safeParse({ op: 'format', sheet: 'Sheet1', range: 'A1:B9', format: 'money', currency: 'SAR' }).success).toBe(true);
    expect(sheetOpSchema.safeParse({ op: 'set', sheet: 'Sheet1', cells: [{ at: 'b2', v: 1 }] }).success).toBe(false);
    expect(sheetOpSchema.safeParse({ op: 'macro', sheet: 'Sheet1' }).success).toBe(false);
  });
});

describe('sheet answers and pushes', () => {
  it('are the open book or a problem from the list', () => {
    expect(sheetBookSchema.safeParse(book).success).toBe(true);
    expect(sheetBookSchema.safeParse({ ...book, path: 'C:\\a.xlsx' }).success).toBe(false);
    expect(sheetResponseSchemas['sheets.edit'].safeParse({ ok: true, book, touched: 1 }).success).toBe(true);
    expect(sheetResponseSchemas['sheets.edit'].safeParse({ ok: false, problem: 'sheet_locked', lock: 'pivot' }).success).toBe(true);
    expect(sheetResponseSchemas['sheets.edit'].safeParse({ ok: false, problem: 'boom' }).success).toBe(false);
    expect(Object.keys(sheetResponseSchemas).sort()).toEqual(Object.keys(sheetRequestSchemas).sort());
  });

  it('files.changed carries a book, or word that the library changed', () => {
    checkPush(parseFilesChangedPayload, { kind: 'book', token: ID, book, by: ID, batch: ID, touched: 3 });
    checkPush(parseFilesChangedPayload, { kind: 'library' });
  });
});
