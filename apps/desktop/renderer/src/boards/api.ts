/** Boards over the bridge. Every answer is read before it is used, and nothing here throws. */
import type { BridgeChannel, BridgeRequests, MajarraBridge } from '../bridge';
import { HELD } from '../godmode/HeldKey';
import type { BoardChange, BoardContent, BoardPlace, BoardView } from '../featureRequests';

export const BOARD_PROBLEMS = ['gone', 'name_taken', 'full', 'too_large', 'changed', 'nothing', 'no_tools', 'no_chat'] as const;
/** Why main did not do it: `secret` when the words hold a key, `failed` when it did not answer. */
export type BoardProblem = (typeof BOARD_PROBLEMS)[number] | 'secret' | 'failed';

export interface BoardTile {
  id: string;
  name: string;
  content: BoardContent;
  view: BoardView;
  place: BoardPlace;
  contentRev: number;
  changedBy: 'person' | 'bot';
  botId: string | null;
  threadId: string | null;
  routineId: string | null;
  contentAt: string;
  canRefresh: boolean;
  canPutBack: boolean;
}
export interface Board {
  id: string;
  name: string;
  rev: number;
  tiles: BoardTile[];
  /** What Undo and Redo would do, in words; null when there is nothing. */
  undo: string | null;
  redo: string | null;
}
export interface BoardListed {
  id: string;
  name: string;
  tiles: number;
  updatedAt: string;
  threadIds: string[];
}

export type BoardAnswer = { ok: true; board: Board; tileIds: string[] } | { ok: false; problem: BoardProblem };
type Done = { ok: true } | { ok: false; problem: BoardProblem };

type Fields = Record<string, unknown>;
const isFields = (v: unknown): v is Fields => typeof v === 'object' && v !== null && !Array.isArray(v);
const isText = (v: unknown): v is string => typeof v === 'string';
const isWhole = (v: unknown): v is number => Number.isInteger(v);
const orNull = (v: unknown): string | null => (isText(v) ? v : null);
const listOf = <T>(v: unknown, is: (item: unknown) => item is T): v is T[] => Array.isArray(v) && v.every(is);

function isContent(v: unknown): v is BoardContent {
  if (!isFields(v)) return false;
  switch (v.kind) {
    case 'data':
      return listOf(v.columns, isText) && Array.isArray(v.rows) && v.rows.every(Array.isArray);
    case 'numbers':
      return listOf(v.items, (i): i is Fields => isFields(i) && isText(i.label) && isText(i.value));
    case 'diagram':
      return listOf(v.nodes, (n): n is Fields => isFields(n) && isText(n.id) && isText(n.label)) && listOf(v.links, (l): l is Fields => isFields(l) && isText(l.from) && isText(l.to));
    case 'note':
      return isText(v.text);
    case 'page':
      return isText(v.html);
    case 'sheet':
      return isText(v.libraryId);
    default:
      return false;
  }
}
const isPlace = (v: unknown): v is BoardPlace => isFields(v) && [v.x, v.y, v.w, v.h].every(isWhole);

function readTile(v: unknown): BoardTile | null {
  if (!isFields(v) || !isText(v.id) || !isText(v.name) || !isContent(v.content) || !isPlace(v.place) || !isWhole(v.contentRev) || !isText(v.contentAt)) return null;
  return {
    id: v.id,
    name: v.name,
    content: v.content,
    view: (isFields(v.view) ? v.view : {}) as BoardView,
    place: v.place,
    contentRev: v.contentRev,
    changedBy: v.changedBy === 'bot' ? 'bot' : 'person',
    botId: orNull(v.botId),
    threadId: orNull(v.threadId),
    routineId: orNull(v.routineId),
    contentAt: v.contentAt,
    canRefresh: v.canRefresh === true,
    canPutBack: v.canPutBack === true,
  };
}

function readBoard(v: unknown): Board | null {
  if (!isFields(v) || !isText(v.id) || !isText(v.name) || !isWhole(v.rev) || !Array.isArray(v.tiles)) return null;
  const tiles = v.tiles.map(readTile);
  if (tiles.includes(null)) return null;
  return { id: v.id, name: v.name, rev: v.rev, tiles: tiles as BoardTile[], undo: orNull(v.undo), redo: orNull(v.redo) };
}

const HOLDS_KEY = { ok: false, problem: 'secret' };
/** What main answered, or undefined when it did not or could not. */
async function ask<C extends BridgeChannel>(bridge: MajarraBridge, channel: C, payload: BridgeRequests[C]): Promise<unknown> {
  if (!bridge.channels.includes(channel)) return undefined;
  try {
    const reply: unknown = await bridge.invoke(channel, payload);
    if (!isFields(reply)) return undefined;
    if (reply.ok !== true) return isFields(reply.error) && reply.error.code === HELD ? HOLDS_KEY : undefined;
    return reply.data;
  } catch {
    return undefined;
  }
}

const problemOf = (v: unknown): BoardProblem => (v === HOLDS_KEY ? 'secret' : (BOARD_PROBLEMS.find((p) => isFields(v) && v.problem === p) ?? 'failed'));

type Changing = 'board.create' | 'board.rename' | 'board.keep' | 'board.change' | 'board.undo' | 'board.redo';
/** Any step on a board: the board after it, or why not. */
export async function boardStep<C extends Changing>(bridge: MajarraBridge, channel: C, payload: BridgeRequests[C]): Promise<BoardAnswer> {
  const data = await ask(bridge, channel, payload);
  const board = isFields(data) && data.ok === true ? readBoard(data.board) : null;
  if (!board) return { ok: false, problem: problemOf(data) };
  return { ok: true, board, tileIds: isFields(data) && listOf(data.tileIds, isText) ? data.tileIds : [] };
}

export const changeBoard = (bridge: MajarraBridge, boardId: string, changes: BoardChange[]): Promise<BoardAnswer> => boardStep(bridge, 'board.change', { boardId, changes });

/** The board; null when there is none by that id, and undefined when it could not be read. */
export async function getBoard(bridge: MajarraBridge, boardId: string): Promise<Board | null | undefined> {
  const data = await ask(bridge, 'board.get', { boardId });
  return data === null ? null : (readBoard(data) ?? undefined);
}

export interface BoardList {
  /** The one used last comes first. */
  boards: BoardListed[];
  removed: { id: string; name: string }[];
}
export async function listBoards(bridge: MajarraBridge): Promise<BoardList | null> {
  const data = await ask(bridge, 'board.list', {});
  if (!isFields(data) || !Array.isArray(data.boards)) return null;
  const boards = data.boards.flatMap((b: unknown): BoardListed[] =>
    isFields(b) && isText(b.id) && isText(b.name) && isText(b.updatedAt)
      ? [{ id: b.id, name: b.name, tiles: isWhole(b.tiles) ? b.tiles : 0, updatedAt: b.updatedAt, threadIds: listOf(b.threadIds, isText) ? b.threadIds : [] }]
      : [],
  );
  const removed = Array.isArray(data.removed) ? data.removed.flatMap((b: unknown) => (isFields(b) && isText(b.id) && isText(b.name) ? [{ id: b.id, name: b.name }] : [])) : [];
  return { boards, removed };
}

export async function boardDone(bridge: MajarraBridge, channel: 'board.remove' | 'board.restore', boardId: string): Promise<Done> {
  const data = await ask(bridge, channel, { boardId });
  return isFields(data) && data.ok === true ? { ok: true } : { ok: false, problem: problemOf(data) };
}

export interface Refreshed {
  started: { tileId: string; threadId: string }[];
  refused: { tileId: string; problem: BoardProblem }[];
}
/** Asks the bots for new data. Null when main did not answer. */
export async function refreshTiles(bridge: MajarraBridge, tileIds: string[]): Promise<Refreshed | null> {
  const data = await ask(bridge, 'board.refresh', { tileIds });
  if (!isFields(data) || !Array.isArray(data.started) || !Array.isArray(data.refused)) return null;
  return {
    started: data.started.flatMap((s: unknown) => (isFields(s) && isText(s.tileId) && isText(s.threadId) ? [{ tileId: s.tileId, threadId: s.threadId }] : [])),
    refused: data.refused.flatMap((r: unknown) => (isFields(r) && isText(r.tileId) ? [{ tileId: r.tileId, problem: problemOf(r) }] : [])),
  };
}

/** Main's save dialog. `false` when the person closed it, null when it failed. */
export async function savePicture(bridge: MajarraBridge, payload: BridgeRequests['viz.save']): Promise<boolean | null> {
  const data = await ask(bridge, 'viz.save', payload);
  return isFields(data) && typeof data.saved === 'boolean' ? data.saved : null;
}

/** A file in the Library with these rows. */
export async function exportRows(bridge: MajarraBridge, payload: BridgeRequests['sheets.export']): Promise<boolean> {
  const data = await ask(bridge, 'sheets.export', payload);
  return isFields(data) && data.ok === true;
}

/** Main's sandboxed address for a bot's own page, or null. */
export async function pageFrame(bridge: MajarraBridge, html: string): Promise<string | null> {
  const data = await ask(bridge, 'viz.frame', { html });
  return isFields(data) && isText(data.url) ? data.url : null;
}

/** Calls `then` when a board changes, from here or from a bot; returns how to stop. */
export function onBoardChanged(bridge: MajarraBridge, then: (change: { boardId: string; rev: number }) => void): () => void {
  return (
    bridge.onBoardChanged?.((raw: unknown) => {
      if (isFields(raw) && isText(raw.boardId) && isWhole(raw.rev)) then({ boardId: raw.boardId, rev: raw.rev });
    }) ?? (() => {})
  );
}
