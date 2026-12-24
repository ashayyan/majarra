import { describe, expect, it } from 'vitest';
import {
  BOARD_ROWS_MAX,
  boardChangeSchema,
  boardContentSchema,
  boardNameSchema,
  boardPlaceSchema,
  boardRequestSchemas,
  boardResponseSchemas,
  boardSchema,
  parseBoardChangedPayload,
} from '../src/board.js';
import { AT, ID, checkChannels, checkPush } from './channel-table.js';

const note = { kind: 'note', text: 'Ask Sam' };
const tile = { name: 'Note', content: note, view: {} };

describe('board requests', () => {
  checkChannels(boardRequestSchemas, {
    'board.list': { good: {}, bad: null },
    'board.get': { good: { boardId: ID }, bad: { boardId: 'x' } },
    'board.create': { good: { name: 'Sales' }, bad: { name: ' ' } },
    'board.rename': { good: { boardId: ID, name: 'Sales' }, bad: { boardId: ID, name: 'x'.repeat(81) } },
    'board.remove': { good: { boardId: ID }, bad: {} },
    'board.restore': { good: { boardId: ID }, bad: {} },
    'board.keep': { good: { board: { name: 'Sales' }, threadId: ID, tiles: [tile], over: ID }, bad: { board: { id: ID }, threadId: ID, tiles: [tile, tile], over: ID } },
    'board.change': { good: { boardId: ID, changes: [{ op: 'remove', tileId: ID }] }, bad: { boardId: ID, changes: [] } },
    'board.undo': { good: { boardId: ID, tileId: ID, force: true }, bad: { boardId: ID, force: false } },
    'board.redo': { good: { boardId: ID }, bad: { boardId: 1 } },
    'board.refresh': { good: { tileIds: [ID] }, bad: { tileIds: [] } },
    'viz.save': { good: { name: 'Chart', format: 'svg', text: '<svg/>' }, bad: { name: 'Chart', format: 'csv', text: 'a' } },
  });
});

describe('what a tile holds', () => {
  const data = (rows: unknown[][], columns: string[] = ['Month', 'Sales']) => ({ kind: 'data', columns, rows });
  const diagram = (nodes: { id: string; label: string }[], links: { from: string; to: string }[]) => ({ kind: 'diagram', nodes, links });

  it('is a table with named columns and even rows', () => {
    expect(boardContentSchema.safeParse(data([['May', 4], ['June', null]])).success).toBe(true);
    expect(boardContentSchema.safeParse(data([['May']])).success).toBe(false);
    expect(boardContentSchema.safeParse(data([], ['A', 'A'])).success).toBe(false);
    expect(boardContentSchema.safeParse(data(Array.from({ length: BOARD_ROWS_MAX + 1 }, () => ['May', 1]))).success).toBe(false);
  });

  it('is a diagram whose links name its own boxes', () => {
    const a = { id: 'a', label: 'A' };
    expect(boardContentSchema.parse(diagram([a, { id: 'b', label: 'B' }], [{ from: 'a', to: 'b' }]))).toMatchObject({ direction: 'down', nodes: [{ shape: 'box' }, { shape: 'box' }], links: [{ line: 'solid', arrow: 'end' }] });
    expect(boardContentSchema.safeParse(diagram([a], [{ from: 'a', to: 'z' }])).success).toBe(false);
    expect(boardContentSchema.safeParse(diagram([a, a], [])).success).toBe(false);
  });

  it('names a sheet by its library item, never a path', () => {
    expect(boardContentSchema.safeParse({ kind: 'sheet', libraryId: ID, range: 'A1:C20' }).success).toBe(true);
    expect(boardContentSchema.safeParse({ kind: 'sheet', path: 'C:\\a.xlsx' }).success).toBe(false);
  });

  it('stays on the grid, and its name keeps to one line', () => {
    expect(boardPlaceSchema.safeParse({ x: 6, y: 0, w: 6, h: 4 }).success).toBe(true);
    expect(boardPlaceSchema.safeParse({ x: 7, y: 0, w: 6, h: 4 }).success).toBe(false);
    expect(boardNameSchema.safeParse('a\nb').success).toBe(false);
    expect(boardNameSchema.safeParse('a\u202eb').success).toBe(false);
  });

  it('only a diagram or a note is edited by hand', () => {
    expect(boardChangeSchema.safeParse({ op: 'content', tileId: ID, contentRev: 0, content: note }).success).toBe(true);
    expect(boardChangeSchema.safeParse({ op: 'content', tileId: ID, contentRev: 0, content: { kind: 'page', html: '<p>' } }).success).toBe(false);
  });
});

describe('board answers and pushes', () => {
  const board = {
    id: ID,
    name: 'Sales',
    rev: 3,
    tiles: [{ id: ID, name: 'Note', content: note, view: {}, place: { x: 0, y: 0, w: 6, h: 4 }, contentRev: 1, changedBy: 'bot', botId: ID, threadId: ID, routineId: null, contentAt: AT, canRefresh: true, canPutBack: false }],
    undo: 'Move Note',
    redo: null,
  };

  it('are a whole board or a problem from the list', () => {
    expect(boardSchema.safeParse(board).success).toBe(true);
    expect(boardResponseSchemas['board.change'].safeParse({ ok: true, board, tileIds: [ID] }).success).toBe(true);
    expect(boardResponseSchemas['board.change'].safeParse({ ok: false, problem: 'changed' }).success).toBe(true);
    expect(boardResponseSchemas['board.change'].safeParse({ ok: false, problem: 'boom' }).success).toBe(false);
    expect(Object.keys(boardResponseSchemas).sort()).toEqual(Object.keys(boardRequestSchemas).sort());
  });

  it('board.changed says which board, which tile and whose change', () => {
    checkPush(parseBoardChangedPayload, { boardId: ID, rev: 4, by: 'bot', threadId: ID, tileId: null });
  });
});
