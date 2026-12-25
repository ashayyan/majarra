import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { DatabaseSync } from 'node:sqlite';
import {
  BOARD_CONTENT_BYTES_MAX,
  BOARD_TILES_MAX,
  BOARDS_MAX,
  boardResponseSchemas,
  boardSchema,
  type Board,
  type BoardChange,
  type BoardChangedPayload,
  type BoardContent,
  type BoardResult,
} from '@majarra/shared';
import { BotStore, ThreadStore, openDatabase, runMigrations } from '../../src/store/index.js';
import { RoutineStore } from '../../src/routines/routine-store.js';
import { BOARD_HISTORY_BYTES_MAX, BOARD_STEPS_MAX, BoardStore, type DrawInput, type DrawResult } from '../../src/boards/board-store.js';

let db: DatabaseSync;
let store: BoardStore;
let changes: BoardChangedPayload[];
let clock: number;
let botId: string;
let threadId: string;
let routineId: string;

const DAY = 24 * 60 * 60 * 1000;
const sales = (...rows: [string, number][]): BoardContent => ({ kind: 'data', columns: ['Month', 'Sales'], rows });
const diagram = (...ids: string[]): Extract<BoardContent, { kind: 'diagram' }> => ({
  kind: 'diagram',
  direction: 'down',
  nodes: ids.map((id) => ({ id, label: id, shape: 'box' })),
  links: [],
});
const note = (text: string): Extract<BoardContent, { kind: 'note' }> => ({ kind: 'note', text });
const bars = { as: 'bar' as const, x: 'Month', y: ['Sales'], stacked: false, filters: [], sort: null };

beforeEach(() => {
  db = openDatabase(':memory:');
  runMigrations(db);
  clock = Date.parse('2026-12-23T09:00:00.000Z');
  const now = () => new Date((clock += 1000));
  botId = new BotStore(db).create({ name: 'Atlas', avatar: 'sky' }).id;
  threadId = new ThreadStore(db).create({ title: 'Numbers', botId }).id;
  routineId = new RoutineStore(db).create({ name: 'Morning', botId, prompt: 'x', schedule: { kind: 'cron', expr: '0 9 * * *' } }).id;
  changes = [];
  store = new BoardStore({ db, now, onChange: (e) => changes.push(e) });
});
afterEach(() => db.close());

const ok = (result: BoardResult): Board => {
  if (!result.ok) throw new Error(result.problem);
  return boardSchema.parse(result.board);
};
const drawn = (result: DrawResult): Extract<DrawResult, { ok: true }> => {
  if (!result.ok) throw new Error(result.why);
  return result;
};
const draw = (input: Partial<DrawInput> & { content: BoardContent }): DrawResult => store.draw({ board: 'Sales', tile: 'Revenue', botId, threadId, ...input });
const change = (board: Board, ...list: BoardChange[]): Board => ok(store.change(board.id, list));
const tileOf = (board: Board, name: string) => {
  const tile = board.tiles.find((t) => t.name === name);
  if (!tile) throw new Error(`no tile ${name}`);
  return tile;
};
const current = (id: string): Board => {
  const board = store.get(id);
  if (!board) throw new Error('no board');
  return board;
};
const kept = (name: string, content: BoardContent): Board =>
  ok(store.keep({ board: { name: 'Sales' }, threadId, tiles: [{ name, content, view: content.kind === 'data' ? bars : {} }] }));
const steps = (): { actor: string; label: string; undone: number }[] => db.prepare('SELECT actor, label, undone FROM board_step ORDER BY seq').all() as never;

describe('names', () => {
  it('two boards may not share a name, and a restored one gets (2)', () => {
    const first = ok(store.create('Sales'));
    expect(store.create(' sales ')).toEqual({ ok: false, problem: 'name_taken' });
    expect(store.remove(first.id)).toEqual({ ok: true });
    const second = ok(store.create('SALES'));
    expect(store.restore(first.id)).toEqual({ ok: true });
    expect(current(first.id).name).toBe('Sales (2)');
    expect(store.rename(first.id, 'sales')).toEqual({ ok: false, problem: 'name_taken' });
    expect(ok(store.rename(second.id, 'Sales')).name).toBe('Sales');
  });

  it('a board and a tile are found by name whatever its case or spacing, or by id', () => {
    const made = drawn(draw({ board: 'Weekly  numbers', content: sales(['May', 1]) }));
    expect(store.find(' weekly NUMBERS ')?.id).toBe(made.board);
    expect(store.find(made.board)?.name).toBe('Weekly numbers');
    expect(store.find('Nothing')).toBeNull();
    const again = drawn(draw({ board: 'WEEKLY numbers', tile: ' revenue ', content: sales(['May', 2]) }));
    expect(again).toMatchObject({ made: 'update', board: made.board, tile: made.tile });
  });

  it('a second tile of the same name gets (2) when the person keeps or adds it, and a rename is refused', () => {
    const board = kept('Revenue', sales(['May', 1]));
    const two = kept('revenue', sales(['June', 1]));
    expect(two.tiles.map((t) => t.name)).toEqual(['Revenue', 'revenue (2)']);
    const id = tileOf(two, 'revenue (2)').id;
    expect(store.change(board.id, [{ op: 'name', tileId: id, name: 'Revenue' }])).toEqual({ ok: false, problem: 'name_taken' });
    const long = 'x'.repeat(80);
    const longs = change(change(board, { op: 'add', name: long, content: note('a') }), { op: 'add', name: long, content: note('b') });
    expect(tileOf(longs, `${'x'.repeat(76)} (2)`).content).toEqual(note('b'));
  });
});

describe('a bot draws', () => {
  it('makes the board, then the tile, then updates it', () => {
    expect(draw({ content: sales(['May', 1]), view: bars })).toMatchObject({ ok: true, made: 'board', missing: [] });
    expect(draw({ tile: 'Costs', content: sales(['May', 1]) })).toMatchObject({ ok: true, made: 'tile' });
    const done = drawn(draw({ content: sales(['May', 1], ['June', 2]) }));
    expect(done.made).toBe('update');
    const board = current(done.board);
    expect(tileOf(board, 'Revenue')).toMatchObject({ view: bars, changedBy: 'bot', botId, threadId, contentRev: 1, canRefresh: true, canPutBack: true });
    expect(tileOf(board, 'Costs')).toMatchObject({ view: { as: 'table', y: [] }, place: { x: 6, y: 0, w: 6, h: 7 }, canPutBack: false });
    expect(changes.map((c) => [c.by, c.threadId, c.tileId, c.rev])).toEqual([
      ['bot', threadId, done.tile, 1],
      ['bot', threadId, tileOf(board, 'Costs').id, 2],
      ['bot', threadId, done.tile, 3],
    ]);
  });

  it('an update by a bot changes content and leaves place, view, name and routine as they were', () => {
    const { board, tile } = drawn(draw({ content: sales(['May', 1]) }));
    change(
      current(board),
      { op: 'place', tileId: tile, place: { x: 2, y: 4, w: 5, h: 9 } },
      { op: 'view', tileId: tile, view: bars },
      { op: 'name', tileId: tile, name: 'Income' },
      { op: 'routine', tileId: tile, routineId },
    );
    const before = tileOf(current(board), 'Income');
    draw({ board, tile, content: sales(['June', 5]), view: { ...bars, as: 'pie' } });
    const after = current(board).tiles;
    expect(after).toHaveLength(1);
    expect(after[0]).toEqual({ ...before, content: sales(['June', 5]), contentRev: 1, contentAt: after[0]?.contentAt, changedBy: 'bot', canPutBack: true });
    expect(after[0]?.contentAt).not.toBe(before.contentAt);
  });

  it('names the columns the chart lost', () => {
    const { board, tile } = drawn(draw({ content: sales(['May', 1]), view: bars }));
    change(current(board), {
      op: 'view',
      tileId: tile,
      view: { ...bars, filters: [{ column: 'Sales', op: 'over', value: '1' }], sort: { column: 'Month', direction: 'asc' } },
    });
    expect(draw({ content: { kind: 'data', columns: ['Month', 'Income'], rows: [['May', 1]] } })).toMatchObject({ ok: true, missing: ['Sales'] });
    expect(tileOf(current(board), 'Revenue').view).toMatchObject({ x: 'Month', y: ['Sales'] });
  });

  it("a stale diagram is refused and the person's box is still there", () => {
    const { board, tile } = drawn(draw({ content: diagram('pay', 'ship') }));
    change(current(board), { op: 'content', tileId: tile, contentRev: 0, content: diagram('pay', 'ship', 'refund') });
    const stale = { ok: false, why: 'changed', current: diagram('pay', 'ship', 'refund'), contentRev: 1 };
    expect(draw({ content: diagram('pay'), basedOn: 0 })).toEqual(stale);
    expect(draw({ content: diagram('pay') })).toEqual(stale);
    expect(tileOf(current(board), 'Revenue').content).toEqual(diagram('pay', 'ship', 'refund'));
    expect(draw({ content: diagram('pay', 'refund'), basedOn: 1 })).toMatchObject({ ok: true, made: 'update' });
  });

  it('refuses another kind, and an id that is no longer there', () => {
    const { board, tile } = drawn(draw({ content: sales(['May', 1]) }));
    expect(draw({ content: note('Hi') })).toEqual({ ok: false, why: 'other_kind' });
    change(current(board), { op: 'remove', tileId: tile });
    expect(draw({ tile, content: sales(['May', 1]) })).toEqual({ ok: false, why: 'removed' });
    expect(current(board).tiles).toEqual([]);
    store.remove(board);
    expect(draw({ board, content: sales(['May', 1]) })).toEqual({ ok: false, why: 'removed' });
    expect(store.list()).toEqual([]);
  });

  it('the same rows again count as fresh and leave no step behind', () => {
    const { board } = drawn(draw({ content: sales(['May', 1]) }));
    const before = tileOf(current(board), 'Revenue');
    draw({ content: sales(['May', 1]) });
    const after = tileOf(current(board), 'Revenue');
    expect(after).toEqual({ ...before, contentAt: after.contentAt });
    expect(after.contentAt > before.contentAt).toBe(true);
    expect(steps()).toEqual([{ actor: 'bot', label: 'Make Sales', undone: 0 }]);
  });

  it('a tile that fills the board or passes the size is refused, and nothing is left behind', () => {
    expect(draw({ content: { kind: 'page', html: '€'.repeat(BOARD_CONTENT_BYTES_MAX / 3) } })).toEqual({ ok: false, why: 'too_large' });
    expect(store.list()).toEqual([]);
    for (let i = 0; i < BOARD_TILES_MAX; i++) drawn(draw({ tile: `Tile ${String(i)}`, content: note('') }));
    expect(draw({ tile: 'One more', content: note('') })).toEqual({ ok: false, why: 'full' });
    const page = { kind: 'page' as const, html: 'x'.repeat(299_000) };
    for (let i = 0; i < 13; i++) drawn(draw({ board: 'Pages', tile: `Page ${String(i)}`, content: page }));
    expect(draw({ board: 'Pages', tile: 'Page 13', content: page })).toEqual({ ok: false, why: 'too_large' });
    expect(store.find('Pages')?.tiles).toHaveLength(13);
  });

  it('a chat or bot that is gone is left out', () => {
    const { board } = drawn(draw({ content: sales(['May', 1]), botId: crypto.randomUUID(), threadId: crypto.randomUUID() }));
    expect(tileOf(current(board), 'Revenue')).toMatchObject({ botId: null, threadId: null, canRefresh: false });
  });
});

describe('the person keeps', () => {
  it('makes a board by name, or adds to one, as one step of several tiles', () => {
    const result = store.keep({
      board: { name: 'Sales' },
      threadId,
      tiles: [{ name: 'Revenue', content: sales(['May', 1]), view: bars }, { name: 'To do', content: note('Call'), view: {} }],
    });
    const board = ok(result);
    expect(result.ok && result.tileIds).toEqual(board.tiles.map((t) => t.id));
    expect(tileOf(board, 'Revenue')).toMatchObject({ changedBy: 'person', botId, threadId, view: bars });
    expect(board.undo).toBe('Keep Revenue and 1 more');
    expect(changes).toEqual([{ boardId: board.id, rev: 1, by: 'person', threadId, tileId: board.tiles[0]?.id }]);
    expect(ok(store.undo(board.id)).tiles).toEqual([]);
    expect(ok(store.redo(board.id)).tiles.map((t) => t.id)).toEqual(board.tiles.map((t) => t.id));
    expect(store.keep({ board: { id: crypto.randomUUID() }, threadId: null, tiles: [] })).toEqual({ ok: false, problem: 'gone' });
  });

  it('over a tile replaces its content only', () => {
    const board = kept('Revenue', sales(['May', 1]));
    const tileId = tileOf(board, 'Revenue').id;
    change(board, { op: 'place', tileId, place: { x: 6, y: 2, w: 6, h: 8 } });
    const over = (content: BoardContent, id = tileId) =>
      store.keep({ board: { id: board.id }, threadId: null, over: id, tiles: [{ name: 'Other', content, view: content.kind === 'data' ? { ...bars, as: 'pie' } : {} }] });
    const after = ok(over(sales(['June', 3])));
    expect(after.tiles).toHaveLength(1);
    expect(after.tiles[0]).toMatchObject({ name: 'Revenue', view: bars, place: { x: 6, y: 2, w: 6, h: 8 }, content: sales(['June', 3]), threadId });
    expect(after.undo).toBe('Update Revenue');
    expect(over(note('Hi'))).toEqual({ ok: false, problem: 'nothing' });
    expect(over(sales(['July', 1]), crypto.randomUUID())).toEqual({ ok: false, problem: 'gone' });
  });
});

describe('the person changes', () => {
  it('a batch with one bad change writes nothing', () => {
    const board = kept('Revenue', sales(['May', 1]));
    const tileId = tileOf(board, 'Revenue').id;
    changes = [];
    expect(store.change(board.id, [{ op: 'name', tileId, name: 'Income' }, { op: 'remove', tileId: crypto.randomUUID() }])).toEqual({ ok: false, problem: 'gone' });
    expect(current(board.id)).toEqual(board);
    expect(changes).toEqual([]);
    expect(store.change(crypto.randomUUID(), [{ op: 'remove', tileId }])).toEqual({ ok: false, problem: 'gone' });
  });

  it('a view of another kind is refused', () => {
    const board = ok(store.keep({ board: { name: 'Sales' }, threadId, tiles: [{ name: 'Flow', content: diagram('a'), view: { at: { a: { x: 1, y: 2 } } } }, { name: 'Revenue', content: sales(['May', 1]), view: {} }] }));
    expect(tileOf(board, 'Revenue').view).toEqual({ as: 'table', x: null, y: [], stacked: false, filters: [], sort: null });
    expect(store.change(board.id, [{ op: 'view', tileId: tileOf(board, 'Flow').id, view: bars }])).toEqual({ ok: false, problem: 'nothing' });
    expect(store.change(board.id, [{ op: 'view', tileId: tileOf(board, 'Revenue').id, view: { at: {} } }])).toEqual({ ok: false, problem: 'nothing' });
    expect(store.change(board.id, [{ op: 'add', name: 'N', content: note(''), view: { at: {} } }])).toEqual({ ok: false, problem: 'nothing' });
    expect(store.change(board.id, [{ op: 'content', tileId: tileOf(board, 'Flow').id, contentRev: 0, content: note('') }])).toEqual({ ok: false, problem: 'nothing' });
  });

  it('an edit made on an older version is refused', () => {
    const { board, tile } = drawn(draw({ content: note('a') }));
    draw({ content: note('b'), basedOn: 0 });
    expect(store.change(board, [{ op: 'content', tileId: tile, contentRev: 0, content: note('c') }])).toEqual({ ok: false, problem: 'changed' });
    const after = change(current(board), { op: 'content', tileId: tile, contentRev: 1, content: note('c') });
    expect(after.tiles[0]).toMatchObject({ content: note('c'), contentRev: 2, changedBy: 'person', botId, threadId });
  });

  it('nothing changed leaves no step', () => {
    const board = kept('Revenue', sales(['May', 1]));
    const tile = tileOf(board, 'Revenue');
    expect(change(board, { op: 'place', tileId: tile.id, place: tile.place }, { op: 'name', tileId: tile.id, name: 'Revenue' })).toEqual(board);
    expect(steps()).toHaveLength(1);
  });

  it('a routine that is not there is refused', () => {
    const board = kept('Revenue', sales(['May', 1]));
    const tileId = tileOf(board, 'Revenue').id;
    expect(store.change(board.id, [{ op: 'routine', tileId, routineId: crypto.randomUUID() }])).toEqual({ ok: false, problem: 'gone' });
    expect(change(board, { op: 'routine', tileId, routineId }).tiles[0]).toMatchObject({ routineId });
  });

  it('a tile dropped on another one keeps its place, and the other goes below it', () => {
    kept('Revenue', sales(['May', 1]));
    const board = kept('Costs', sales(['May', 1]));
    const moved = change(board, { op: 'place', tileId: tileOf(board, 'Costs').id, place: { x: 0, y: 0, w: 6, h: 7 } });
    expect(moved.tiles.map((t) => [t.name, t.place.x, t.place.y])).toEqual([['Costs', 0, 0], ['Revenue', 0, 7]]);
    expect(ok(store.undo(board.id)).tiles).toEqual(board.tiles);
  });

  it('says what each step was', () => {
    const board = kept('Revenue', sales(['May', 1]));
    const tileId = tileOf(board, 'Revenue').id;
    const label = (...list: BoardChange[]) => change(board, ...list).undo;
    expect(label({ op: 'place', tileId, place: { x: 1, y: 0, w: 6, h: 7 } })).toBe('Move Revenue');
    expect(label({ op: 'place', tileId, place: { x: 1, y: 0, w: 7, h: 7 } })).toBe('Resize Revenue');
    expect(label({ op: 'view', tileId, view: { ...bars, as: 'line' } })).toBe('Change Revenue');
    expect(label({ op: 'add', name: 'To do', content: note('') })).toBe('Add To do');
    expect(label({ op: 'name', tileId, name: 'Income' })).toBe('Rename Revenue');
    expect(label({ op: 'view', tileId, view: bars }, { op: 'remove', tileId })).toBe('Change Income and 1 more');
    expect(ok(store.rename(board.id, 'Shop')).undo).toBe('Rename the board');
  });
});

describe('undo and redo', () => {
  it('takes back every kind of change, one step at a time, and puts it back', () => {
    const states = [kept('Flow', diagram('a', 'b'))];
    const board = states[0] as Board;
    const tileId = tileOf(board, 'Flow').id;
    states.push(change(board, { op: 'place', tileId, place: { x: 3, y: 0, w: 9, h: 10 } }));
    states.push(change(board, { op: 'view', tileId, view: { at: { a: { x: 5, y: 6 } } } }));
    states.push(change(board, { op: 'content', tileId, contentRev: 0, content: diagram('a', 'b', 'c') }));
    states.push(change(board, { op: 'name', tileId, name: 'Orders' }, { op: 'routine', tileId, routineId }));
    states.push(ok(store.rename(board.id, 'Shop')));
    states.push(change(board, { op: 'add', name: 'To do', content: note('x') }));
    states.push(change(board, { op: 'remove', tileId }));
    const plain = (b: Board) => ({ name: b.name, undo: b.undo, tiles: b.tiles.map((t) => ({ ...t, contentRev: 0, canPutBack: false })) });
    for (const state of states.slice(0, -1).reverse()) expect(plain(ok(store.undo(board.id)))).toEqual(plain(state));
    expect(ok(store.undo(board.id)).tiles).toEqual([]);
    expect(store.undo(board.id)).toEqual({ ok: false, problem: 'nothing' });
    for (const state of states) expect(plain(ok(store.redo(board.id)))).toEqual(plain(state));
    expect(store.redo(board.id)).toEqual({ ok: false, problem: 'nothing' });
  });

  it("Ctrl+Z after a bot's update takes back the person's move, not the update", () => {
    const { board, tile } = drawn(draw({ content: sales(['May', 1]) }));
    const before = tileOf(current(board), 'Revenue').place;
    change(current(board), { op: 'place', tileId: tile, place: { x: 6, y: 3, w: 6, h: 7 } });
    draw({ content: sales(['June', 2]) });
    const after = ok(store.undo(board)).tiles[0];
    expect(after).toMatchObject({ place: before, content: sales(['June', 2]) });
    expect(store.undo(board)).toEqual({ ok: false, problem: 'nothing' });
  });

  it('gives an old name that a bot took since a number, so that no step is stuck', () => {
    const board = kept('Notes', note('mine'));
    const { id: tileId } = tileOf(board, 'Notes');
    change(board, { op: 'place', tileId, place: { x: 3, y: 0, w: 9, h: 10 } });
    change(board, { op: 'name', tileId, name: 'Old notes' });
    drawn(draw({ board: board.name, tile: 'Notes', content: note('theirs') }));
    expect(tileOf(ok(store.undo(board.id)), 'Notes (2)').id).toBe(tileId);
    expect(tileOf(ok(store.redo(board.id)), 'Old notes').id).toBe(tileId);
    store.undo(board.id);
    expect(tileOf(ok(store.undo(board.id)), 'Notes (2)').place).toEqual(tileOf(board, 'Notes').place);
    const was = current(board.id).name;
    store.rename(board.id, 'Shop');
    drawn(draw({ board: was, tile: 'Other', content: note('x') }));
    expect(ok(store.undo(board.id)).name).toBe(`${was} (2)`);
  });

  it('undo over a later bot update answers changed, and force puts it back', () => {
    const { board, tile } = drawn(draw({ content: note('one') }));
    change(current(board), { op: 'content', tileId: tile, contentRev: 0, content: note('two') });
    draw({ content: note('three'), basedOn: 1 });
    expect(store.undo(board)).toEqual({ ok: false, problem: 'changed' });
    expect(current(board).tiles[0]?.content).toEqual(note('three'));
    expect(ok(store.undo(board, { force: true })).tiles[0]?.content).toEqual(note('one'));
    expect(ok(store.redo(board)).tiles[0]?.content).toEqual(note('three'));
  });

  it("putting a tile's last version back is a step of its own", () => {
    const { board, tile } = drawn(draw({ content: sales(['May', 1]) }));
    expect(store.undo(board, { tileId: tile })).toEqual({ ok: false, problem: 'nothing' });
    draw({ content: sales(['June', 2]) });
    const back = ok(store.undo(board, { tileId: tile }));
    expect(back.undo).toBe('Put back Revenue');
    expect(back.tiles[0]).toMatchObject({ content: sales(['May', 1]), changedBy: 'bot', contentRev: 2, canPutBack: true });
    expect(ok(store.undo(board)).tiles[0]?.content).toEqual(sales(['June', 2]));
    expect(store.undo(board, { tileId: crypto.randomUUID() })).toEqual({ ok: false, problem: 'gone' });
  });

  it('a new step by the person drops what they had undone, and a bot update does not', () => {
    const board = kept('Revenue', sales(['May', 1]));
    const tileId = tileOf(board, 'Revenue').id;
    change(board, { op: 'name', tileId, name: 'Income' });
    expect(ok(store.undo(board.id)).redo).toBe('Rename Revenue');
    draw({ content: sales(['June', 2]) });
    expect(current(board.id).redo).toBe('Rename Revenue');
    expect(change(board, { op: 'view', tileId, view: { ...bars, as: 'line' } }).redo).toBeNull();
    expect(store.redo(board.id)).toEqual({ ok: false, problem: 'nothing' });
  });

  it('putting a removed tile back works after its bot and chat were deleted', () => {
    const board = kept('Revenue', sales(['May', 1]));
    const tile = tileOf(board, 'Revenue');
    change(board, { op: 'routine', tileId: tile.id, routineId });
    change(board, { op: 'remove', tileId: tile.id });
    db.exec('DELETE FROM routine; DELETE FROM thread; DELETE FROM bot;');
    expect(ok(store.undo(board.id)).tiles).toEqual([{ ...tile, botId: null, threadId: null, routineId: null, canRefresh: false }]);
  });

  it('a tile put back under a name taken since gets (2), and one put back over another pushes it down', () => {
    const board = kept('Revenue', sales(['May', 1]));
    change(board, { op: 'remove', tileId: tileOf(board, 'Revenue').id });
    draw({ content: sales(['June', 2]) });
    expect(ok(store.undo(board.id)).tiles.map((t) => [t.name, t.place.y])).toEqual([['Revenue (2)', 0], ['Revenue', 7]]);
    const redone = ok(store.redo(board.id)).tiles;
    expect(redone.map((t) => [t.name, t.place.y])).toEqual([['Revenue', 0]]);
  });

  it('history stays under 50 steps and 8 MB', () => {
    const board = kept('Page', { kind: 'page', html: 'x' });
    const tileId = tileOf(board, 'Page').id;
    for (let i = 0; i < BOARD_STEPS_MAX + 5; i++) change(board, { op: 'name', tileId, name: `Page ${String(i)}` });
    expect(steps()).toHaveLength(BOARD_STEPS_MAX);
    for (let i = 0; i < 40; i++) draw({ tile: tileId, content: { kind: 'page', html: `${String(i)}${'€'.repeat(99_000)}` } });
    const { bytes, count } = db.prepare('SELECT sum(octet_length(patches_json)) AS bytes, count(*) AS count FROM board_step').get() as { bytes: number; count: number };
    expect(bytes).toBeLessThanOrEqual(BOARD_HISTORY_BYTES_MAX);
    expect(count).toBeGreaterThan(20);
    expect(count).toBeLessThan(40);
  });
});

describe('boards as a whole', () => {
  it('deleting a routine, bot or chat leaves the tile', () => {
    const board = kept('Revenue', sales(['May', 1]));
    change(board, { op: 'routine', tileId: tileOf(board, 'Revenue').id, routineId });
    db.exec('DELETE FROM routine; DELETE FROM thread; DELETE FROM bot;');
    expect(current(board.id).tiles[0]).toMatchObject({ content: sales(['May', 1]), botId: null, threadId: null, routineId: null, canRefresh: false });
  });

  it('lists boards with the newest change first, who made it, and the chats behind them', () => {
    const quiet = ok(store.create('Quiet'));
    const { board } = drawn(draw({ content: sales(['May', 1]) }));
    draw({ tile: 'Costs', content: sales(['May', 1]) });
    const listed = () => boardResponseSchemas['board.list'].parse({ boards: store.list(), removed: store.removed() });
    expect(listed().boards.map((b) => [b.id, b.name, b.tiles, b.changedBy, b.threadIds])).toEqual([
      [board, 'Sales', 2, 'bot', [threadId]],
      [quiet.id, 'Quiet', 0, 'person', []],
    ]);
    ok(store.rename(board, 'Shop'));
    expect(listed().boards[0]).toMatchObject({ name: 'Shop', changedBy: 'person' });
    store.remove(quiet.id);
    expect(listed().removed).toEqual([{ id: quiet.id, name: 'Quiet' }]);
    expect(store.get(quiet.id)).toBeNull();
    expect(store.remove(quiet.id)).toEqual({ ok: false, problem: 'gone' });
    expect(store.restore(board)).toEqual({ ok: false, problem: 'nothing' });
  });

  it('at most 100 boards, and a restore counts', () => {
    const first = ok(store.create('First'));
    store.remove(first.id);
    for (let i = 0; i < BOARDS_MAX; i++) ok(store.create(`Board ${String(i)}`));
    expect(store.create('One more')).toEqual({ ok: false, problem: 'full' });
    expect(store.restore(first.id)).toEqual({ ok: false, problem: 'full' });
    expect(draw({ board: 'One more', content: note('') })).toEqual({ ok: false, why: 'full' });
  });

  it('a board removed over 30 days ago is erased, with its tiles and steps', () => {
    const old = kept('Revenue', sales(['May', 1]));
    store.remove(old.id);
    clock += 29 * DAY;
    const later = ok(store.create('Later'));
    store.remove(later.id);
    expect(store.prune()).toEqual([]);
    clock += 2 * DAY;
    expect(store.prune()).toEqual([old.id]);
    expect(store.removed().map((b) => b.id)).toEqual([later.id]);
    expect(db.prepare('SELECT (SELECT count(*) FROM board_tile) + (SELECT count(*) FROM board_step) AS n').get()).toEqual({ n: 0 });
    expect(store.restore(old.id)).toEqual({ ok: false, problem: 'gone' });
  });
});

describe('what main asks of a board', () => {
  const gone = '4d3f6a1e-0000-4000-8000-000000000000';

  it('sources names the routine or chat that can bring a tile new data, and leaves out one that is not on a board', () => {
    const made = drawn(draw({ content: sales(['May', 1]) }));
    const board = change(current(made.board), { op: 'routine', tileId: made.tile, routineId }, { op: 'add', name: 'Plan', content: note('x') });
    const plan = tileOf(board, 'Plan').id;
    expect(store.sources([plan, made.tile, gone])).toEqual([
      { tileId: plan, boardId: made.board, kind: 'note', routineId: null, threadId: null },
      { tileId: made.tile, boardId: made.board, kind: 'data', routineId, threadId },
    ]);
    db.prepare('UPDATE thread SET deleted_at = ? WHERE id = ?').run('2026-12-24T00:00:00.000Z', threadId);
    expect(store.sources([made.tile])).toMatchObject([{ threadId: null }]);
    store.remove(made.board);
    expect(store.sources([made.tile])).toEqual([]);
  });

  it('about gives the names on a board and who drew on it last', () => {
    const made = drawn(draw({ content: sales(['May', 1]) }));
    change(current(made.board), { op: 'add', name: 'Plan', content: note('x') });
    expect(store.about(made.board)).toEqual({ name: 'Sales', tiles: ['Revenue', 'Plan'], botId, threadId });
    expect(store.about(ok(store.create('Empty')).id)).toEqual({ name: 'Empty', tiles: [], botId: null, threadId: null });
    store.remove(made.board);
    expect(store.about(made.board)).toBeNull();
  });

  it('about names no bot for a board the person made, whatever was kept or drawn on it, and keeps the bot of one it made', () => {
    const nobody = { botId: null, threadId: null };
    const mine = ok(store.create('Mine'));
    ok(store.keep({ board: { id: mine.id }, threadId, tiles: [{ name: 'Kept', content: note('x'), view: {} }] }));
    drawn(draw({ board: 'Mine', tile: 'Drawn', content: sales(['May', 1]) }));
    expect(store.about(mine.id)).toEqual({ name: 'Mine', tiles: expect.arrayContaining(['Kept', 'Drawn']) as unknown, ...nobody });
    const kept = ok(store.keep({ board: { name: 'From a chat' }, threadId, tiles: [{ name: 'Kept', content: note('x'), view: {} }] }));
    expect(store.about(kept.id)).toMatchObject(nobody);

    const made = drawn(draw({ board: 'Theirs', content: sales(['May', 1]) }));
    for (let i = 0; i < 60; i += 1) ok(store.rename(made.board, `Theirs ${String(i)}`));
    expect(store.about(made.board)).toMatchObject({ botId, threadId });
  });
});
