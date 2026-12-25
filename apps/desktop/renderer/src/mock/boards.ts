/** Boards in the mock bridge (package 3): one sample board with a tile of each kind to draw. */
import type { BoardContent } from '../featureRequests';
import { answer, fields, stamp, type MockPackage } from './packages';

const BOARD = 'b0a2d000-0000-4000-8000-000000000001';
const THREAD = '3f1c2a8e-6b1d-4c1e-9f3a-1a2b3c4d5e01';
const BOT = '7b0c1d2e-3f40-4a51-8b62-7c8d9e0f1a01';
const AT = '2026-12-23T16:00:00.000Z';
const tile = (n: number, name: string, content: BoardContent, view: unknown, place: { x: number; y: number; w: number; h: number }) => ({
  id: `b0a2d000-0000-4000-8000-00000000010${String(n)}`,
  name,
  content,
  view,
  place,
  contentRev: 1,
  changedBy: 'bot',
  botId: BOT,
  threadId: THREAD,
  routineId: null,
  contentAt: AT,
  canRefresh: true,
  canPutBack: false,
});

export const SAMPLE_BOARD = {
  id: BOARD,
  name: 'Shop at a glance',
  rev: 4,
  tiles: [
    tile(1, 'This month', { kind: 'numbers', items: [{ label: 'Orders', value: '318', change: '+12%' }, { label: 'Returns', value: '9' }] }, {}, { x: 0, y: 0, w: 12, h: 3 }),
    tile(
      2,
      'Sales by month',
      { kind: 'data', columns: ['Month', 'Sales', 'Costs'], rows: [['September', 9200, 6100], ['October', 10400, 6900], ['November', 12800, 7200], ['December', 15100, 8000]] },
      { as: 'bar', x: 'Month', y: ['Sales', 'Costs'], stacked: false, filters: [], sort: null },
      { x: 0, y: 3, w: 6, h: 8 },
    ),
    tile(
      3,
      'How an order moves',
      {
        kind: 'diagram',
        direction: 'right',
        nodes: [
          { id: 'order', label: 'Order', shape: 'round' },
          { id: 'paid', label: 'Paid?', shape: 'decision' },
          { id: 'pack', label: 'Pack', shape: 'box' },
          { id: 'ask', label: 'Remind', shape: 'box' },
        ],
        links: [
          { from: 'order', to: 'paid', line: 'solid', arrow: 'end' },
          { from: 'paid', to: 'pack', label: 'Yes', line: 'solid', arrow: 'end' },
          { from: 'paid', to: 'ask', label: 'No', line: 'dashed', arrow: 'end' },
        ],
      },
      {},
      { x: 6, y: 3, w: 6, h: 8 },
    ),
    tile(4, 'To do', { kind: 'note', text: '- Order more boxes\n- Check the November returns' }, {}, { x: 0, y: 11, w: 6, h: 4 }),
  ],
  undo: 'Move Sales by month',
  redo: null,
};

type Tile = Omit<(typeof SAMPLE_BOARD.tiles)[number], 'content' | 'view' | 'botId' | 'threadId' | 'routineId'> & {
  content: BoardContent;
  view: unknown;
  botId: string | null;
  threadId: string | null;
  routineId: string | null;
};
interface Look {
  name: string;
  tiles: Tile[];
}
interface Kept extends Look {
  id: string;
  rev: number;
  updatedAt: string;
  removed: boolean;
  /** What the board was before each step, with the step's words. */
  undo: { words: string; was: Look }[];
  redo: { words: string; was: Look }[];
}
type Change = { op: string; tileId: string; name: string; content: BoardContent; view: unknown; place: Tile['place']; routineId: string | null; contentRev: number };

const SIZES: Readonly<Record<string, { w: number; h: number }>> = { numbers: { w: 12, h: 3 }, diagram: { w: 12, h: 10 }, note: { w: 4, h: 5 } };

function words(change: Change, tile: Tile | undefined): string {
  const name = tile?.name ?? change.name;
  switch (change.op) {
    case 'place':
      return `${change.place.w !== tile?.place.w || change.place.h !== tile.place.h ? 'Resize' : 'Move'} ${name}`;
    case 'name':
      return `Rename ${name}`;
    case 'remove':
      return `Remove ${name}`;
    case 'routine':
      return `Change what keeps ${name} fresh`;
    case 'content':
      return `Edit ${name}`;
    case 'add':
      return `Add ${name}`;
    default:
      return `Change ${name}`;
  }
}

export const createBoardsMock: MockPackage = ({ push }) => {
  const kept = (id: string, look: Look, over: Partial<Kept> = {}): Kept => ({ id, ...structuredClone(look), rev: 1, updatedAt: stamp(), removed: false, undo: [], redo: [], ...over });
  const sample: Look = SAMPLE_BOARD;
  const before: Look = { name: sample.name, tiles: sample.tiles.map((x) => (x.name === 'Sales by month' ? { ...x, place: { ...x.place, y: 15 } } : x)) };
  const boards = [
    kept(BOARD, sample, { rev: SAMPLE_BOARD.rev, updatedAt: AT, undo: [{ words: SAMPLE_BOARD.undo, was: before }] }),
    kept('b0a2d000-0000-4000-8000-000000000002', { name: 'Old numbers', tiles: [] }, { updatedAt: AT, removed: true }),
  ];
  /** The contents a tile had before its last update, for "Put back". */
  const old = new Map<string, Tile['content']>();

  const live = (id: unknown) => boards.find((b) => b.id === id && !b.removed);
  const taken = (name: string, but?: Kept) => boards.some((b) => b !== but && !b.removed && b.name.toLowerCase() === name.toLowerCase());
  const view = (b: Kept) => ({
    id: b.id,
    name: b.name,
    rev: b.rev,
    tiles: b.tiles.map((x) => ({ ...x, canPutBack: old.has(x.id) })),
    undo: b.undo.at(-1)?.words ?? null,
    redo: b.redo.at(-1)?.words ?? null,
  });
  const no = (problem: string) => answer({ ok: false, problem });
  const look = (b: Kept): Look => structuredClone({ name: b.name, tiles: b.tiles });
  const changed = (b: Kept, tileIds?: string[]) => {
    b.rev += 1;
    b.updatedAt = stamp();
    push('board.changed', { boardId: b.id, rev: b.rev, by: 'person', threadId: null, tileId: tileIds?.[0] ?? null });
    return answer({ ok: true, board: view(b), ...(tileIds && { tileIds }) });
  };
  /** One step of the person's: `next` is the board after it. */
  const step = (b: Kept, label: string, next: Look, tileIds?: string[]) => {
    b.undo.push({ words: label, was: look(b) });
    b.redo = [];
    Object.assign(b, next);
    return changed(b, tileIds);
  };
  const turn = (b: Kept, from: 'undo' | 'redo') => {
    const last = b[from].pop();
    if (!last) return no('nothing');
    b[from === 'undo' ? 'redo' : 'undo'].push({ words: last.words, was: look(b) });
    Object.assign(b, last.was);
    return changed(b);
  };
  const make = (name: string): Kept => {
    const b = kept(crypto.randomUUID(), { name, tiles: [] }, { rev: 0 });
    boards.push(b);
    return b;
  };
  const added = (tiles: readonly Tile[], from: Partial<Change>, threadId: string | null): Tile => {
    const content = from.content ?? { kind: 'note', text: '' };
    const size = SIZES[content.kind] ?? { w: 6, h: 8 };
    return {
      id: crypto.randomUUID(),
      name: from.name ?? '',
      content,
      view: from.view ?? {},
      place: from.place ?? { x: 0, y: Math.max(0, ...tiles.map((x) => x.place.y + x.place.h)), ...size },
      contentRev: 1,
      changedBy: 'person',
      botId: null,
      threadId,
      routineId: null,
      contentAt: stamp(),
      canRefresh: threadId !== null,
      canPutBack: false,
    };
  };
  const rewrite = (tile: Tile, content: Tile['content']) => {
    old.set(tile.id, tile.content);
    Object.assign(tile, { content, contentRev: tile.contentRev + 1, changedBy: 'person', contentAt: stamp() });
  };

  return (channel, payload) => {
    const p = fields(payload);
    switch (channel) {
      case 'board.list':
        return answer({
          boards: boards
            .filter((b) => !b.removed)
            .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
            .map((b) => ({
              id: b.id,
              name: b.name,
              tiles: b.tiles.length,
              updatedAt: b.updatedAt,
              changedBy: b.updatedAt === AT ? 'bot' : 'person',
              threadIds: [...new Set(b.tiles.flatMap((x) => x.threadId ?? []))],
            })),
          removed: boards.filter((b) => b.removed).map((b) => ({ id: b.id, name: b.name })),
        });
      case 'board.get': {
        const board = live(p.boardId);
        return answer(board ? view(board) : null);
      }
      case 'board.create': {
        const name = String(p.name).trim();
        return taken(name) ? no('name_taken') : changed(make(name));
      }
      case 'board.keep': {
        const to = fields(p.board);
        const tiles = p.tiles as Change[];
        const threadId = typeof p.threadId === 'string' ? p.threadId : null;
        const named = String(to.name).trim();
        const board = to.id !== undefined ? live(to.id) : (boards.find((b) => !b.removed && b.name.toLowerCase() === named.toLowerCase()) ?? make(named));
        const [first] = tiles;
        if (!board || !first) return no('gone');
        const next = look(board);
        if (p.over !== undefined) {
          const tile = next.tiles.find((x) => x.id === p.over);
          if (!tile) return no('gone');
          if (tile.content.kind !== first.content.kind) return no('nothing');
          rewrite(tile, first.content);
          return step(board, `Update ${tile.name}`, next, [tile.id]);
        }
        if (next.tiles.length + tiles.length > 40) return no('full');
        const ids = tiles.map((from) => {
          const tile = added(next.tiles, from, threadId);
          next.tiles.push(tile);
          return tile.id;
        });
        return step(board, `Keep ${first.name}${tiles.length > 1 ? ` and ${String(tiles.length - 1)} more` : ''}`, next, ids);
      }
      case 'board.refresh': {
        const all = boards.flatMap((b) => (b.removed ? [] : b.tiles));
        const asked = (p.tileIds as string[]).map((id) => ({ id, tile: all.find((x) => x.id === id) }));
        return answer({
          started: asked.flatMap(({ id, tile }) => (tile?.canRefresh && tile.threadId ? [{ tileId: id, threadId: tile.threadId }] : [])),
          refused: asked.flatMap(({ id, tile }) => (tile?.canRefresh && tile.threadId ? [] : [{ tileId: id, problem: tile ? 'no_chat' : 'gone' }])),
        });
      }
      case 'viz.save':
        return answer({ saved: true });
      case 'board.restore': {
        const board = boards.find((b) => b.id === p.boardId);
        if (!board) return no('gone');
        if (!board.removed) return no('nothing');
        for (let n = 2, name = board.name; taken(board.name); n++) board.name = `${name} (${String(n)})`;
        board.removed = false;
        return answer({ ok: true });
      }
      case 'board.rename':
      case 'board.remove':
      case 'board.change':
      case 'board.undo':
      case 'board.redo':
        break;
      default:
        return undefined;
    }
    const board = live(p.boardId);
    if (!board) return no('gone');
    if (channel === 'board.redo') return turn(board, 'redo');
    if (channel === 'board.remove') {
      board.removed = true;
      return answer({ ok: true });
    }
    if (channel === 'board.rename') {
      const name = String(p.name).trim();
      return taken(name, board) ? no('name_taken') : step(board, 'Rename the board', { ...look(board), name });
    }
    const next = look(board);
    if (channel === 'board.undo') {
      if (p.tileId === undefined) return turn(board, 'undo');
      const tile = next.tiles.find((x) => x.id === p.tileId);
      const was = old.get(String(p.tileId));
      if (!tile || !was) return no(tile ? 'nothing' : 'gone');
      rewrite(tile, was);
      return step(board, `Put back ${tile.name}`, next, [tile.id]);
    }
    const changes = p.changes as Change[];
    const [first] = changes;
    const label = first ? words(first, next.tiles.find((x) => x.id === first.tileId)) : '';
    const more = changes.every((c) => c.op === 'place') ? 0 : changes.length - 1;
    for (const c of changes) {
      if (c.op === 'add') {
        next.tiles.push(added(next.tiles, c, null));
        continue;
      }
      const tile = next.tiles.find((x) => x.id === c.tileId);
      if (!tile) return no('gone');
      if (c.op === 'content') {
        if (c.contentRev !== tile.contentRev) return no('changed');
        rewrite(tile, c.content);
      } else if (c.op === 'remove') next.tiles.splice(next.tiles.indexOf(tile), 1);
      else if (c.op === 'place') tile.place = c.place;
      else if (c.op === 'view') tile.view = c.view;
      else if (c.op === 'name') tile.name = c.name;
      else tile.routineId = c.routineId;
    }
    return step(board, more > 0 ? `${label} and ${String(more)} more` : label, next);
  };
};
