import path from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { BoardStore } from '@majarra/core';
import type { BoardChangedPayload, BoardChannel, BoardResponses, IpcRequest } from '@majarra/shared';
import type { AuditSaverDeps } from './audit-export.js';
import type { IpcHandlers } from './ipc-router.js';
import { noopLogger, type Logger } from './log.js';

/**
 * Boards in main (2026-12-24): the store with what follows a change, the board channels, Refresh,
 * and saving a chart or a diagram as a file through main's own dialog.
 */

/** The library as boards see it: one item for each board, so the library finds boards too. */
export interface BoardLibrary {
  /** Makes the item, or brings the one with this `source` and `ref` up to date. */
  record(item: {
    readonly kind: 'board';
    readonly title: string;
    readonly name: string;
    readonly source: 'board';
    readonly ref: string;
    readonly botId: string | null;
    readonly threadId: string | null;
    readonly body: string;
  }): unknown;
  forget(boardId: string): void;
}

export interface OpenBoardsDeps {
  readonly db: DatabaseSync;
  /** createBoardChangedSender. */
  readonly push: (event: BoardChangedPayload) => void;
  readonly library: BoardLibrary;
  readonly log?: Logger;
  readonly now?: () => Date;
}

/**
 * The store as the app runs it: each change is told to the window and kept in the library, and the
 * boards removed over 30 days ago are erased now. A library that fails never fails a change.
 */
export function openBoards(deps: OpenBoardsDeps): BoardStore {
  const { library, log = noopLogger } = deps;
  const inLibrary = (work: () => void): void => {
    try {
      work();
    } catch {
      log({ event: 'board-library-failed' });
    }
  };
  const store = new BoardStore({
    db: deps.db,
    ...(deps.now && { now: deps.now }),
    onChange: (event) => {
      deps.push(event);
      inLibrary(() => {
        // A removed board can still be restored: its item stays until the board is erased.
        const board = store.about(event.boardId);
        if (!board) return;
        const { name, tiles, botId, threadId } = board;
        library.record({ kind: 'board', title: name, name, source: 'board', ref: event.boardId, botId, threadId, body: tiles.join('\n') });
      });
    },
  });
  for (const boardId of store.prune()) inLibrary(() => library.forget(boardId));
  return store;
}

export type BoardsForIpc = Pick<IpcHandlers, BoardChannel>;
export type SaveVisual = (file: IpcRequest<'viz.save'>) => Promise<boolean>;

export interface BoardsDeps {
  readonly store: BoardStore;
  /** Sends the person's message to a chat. Throws the IPC errors thread.send answers with. */
  readonly send: (threadId: string, text: string) => void;
  /** Runs a routine now. Throws the IPC errors routine.runNow answers with. */
  readonly runRoutine: (routineId: string) => { threadId: string };
  /** Whether the chat's bot has the board tools (core's BoardReach). */
  readonly drawsFor: (threadId: string) => boolean;
  readonly routineDraws: (routineId: string) => boolean;
  readonly saveVisual: SaveVisual;
  readonly log?: Logger;
}

export function createBoards(deps: BoardsDeps): BoardsForIpc {
  const { store } = deps;
  return {
    'board.list': async () => ({ boards: store.list(), removed: store.removed() }),
    'board.get': async ({ boardId }) => store.get(boardId),
    'board.create': async ({ name }) => store.create(name),
    'board.rename': async ({ boardId, name }) => store.rename(boardId, name),
    'board.remove': async ({ boardId }) => store.remove(boardId),
    'board.restore': async ({ boardId }) => store.restore(boardId),
    'board.keep': async (input) => store.keep(input),
    'board.change': async ({ boardId, changes }) => store.change(boardId, changes),
    'board.undo': async ({ boardId, tileId, force }) => store.undo(boardId, { ...(tileId !== undefined && { tileId }), ...(force && { force }) }),
    'board.redo': async ({ boardId }) => store.redo(boardId),
    'board.refresh': async ({ tileIds }) => refresh(deps, tileIds),
    'viz.save': async (file) => ({ saved: await deps.saveVisual(file) }),
  };
}

type Refreshed = BoardResponses['board.refresh'];
interface TileOnBoard {
  readonly tileId: string;
  readonly boardId: string;
}

/**
 * Asks for new data: a tile's routine runs now, else its own chat gets one message for all its
 * tiles, as the person's, so every cap applies. When nothing could start, the first chat's error is
 * thrown. When some did, a tile held back by a busy chat or a cap is in neither list.
 */
function refresh(deps: BoardsDeps, asked: readonly string[]): Refreshed {
  const tileIds = [...new Set(asked)];
  const sources = new Map(deps.store.sources(tileIds).map((s) => [s.tileId, s]));
  const refused: Refreshed['refused'] = [];
  const routines = new Map<string, TileOnBoard[]>();
  const chats = new Map<string, TileOnBoard[]>();
  for (const tileId of tileIds) {
    const source = sources.get(tileId);
    if (!source) refused.push({ tileId, problem: 'gone' });
    // A sheet tile shows the sheet as it is now.
    else if (source.kind === 'sheet') refused.push({ tileId, problem: 'nothing' });
    else if (source.routineId !== null) {
      if (deps.routineDraws(source.routineId)) add(routines, source.routineId, source);
      else refused.push({ tileId, problem: 'no_tools' });
    } else if (source.threadId === null) refused.push({ tileId, problem: 'no_chat' });
    else if (deps.drawsFor(source.threadId)) add(chats, source.threadId, source);
    else refused.push({ tileId, problem: 'no_tools' });
  }

  const started: Refreshed['started'] = [];
  const held: { tiles: number; error: unknown }[] = [];
  const begin = (tiles: readonly TileOnBoard[], start: () => string): void => {
    try {
      const threadId = start();
      started.push(...tiles.map(({ tileId }) => ({ tileId, threadId })));
    } catch (error) {
      held.push({ tiles: tiles.length, error });
    }
  };
  for (const [routineId, tiles] of routines) begin(tiles, () => deps.runRoutine(routineId).threadId);
  for (const [threadId, tiles] of chats) {
    begin(tiles, () => {
      deps.send(threadId, refreshText(tiles));
      return threadId;
    });
  }
  if (started.length === 0 && held[0]) throw held[0].error;
  for (const { tiles, error } of held) deps.log?.({ event: 'board-refresh-held', tiles, error: error instanceof Error ? error.name : 'unknown' });
  return { started, refused };
}

function add(groups: Map<string, TileOnBoard[]>, key: string, tile: TileOnBoard): void {
  const group = groups.get(key);
  if (group) group.push(tile);
  else groups.set(key, [tile]);
}

/** Ids only: a bot may have written the names, and they must not arrive as the person's own words. */
function refreshText(tiles: readonly TileOnBoard[]): string {
  const boards = new Map<string, TileOnBoard[]>();
  for (const tile of tiles) add(boards, tile.boardId, tile);
  const which = [...boards].map(([boardId, on]) => `Refresh these tiles on board ${boardId} with new data: ${on.map((t) => t.tileId).join(', ')}.`);
  return `${which.join(' ')} Look at each with boards__look first, keep its columns, then save it with boards__draw.`;
}

export type VisualSaverDeps = AuditSaverDeps;

const FORMATS = Object.freeze({
  svg: { title: 'Save the picture', filter: 'SVG picture', extension: 'svg', name: 'chart' },
  mermaid: { title: 'Save the diagram', filter: 'Mermaid diagram', extension: 'mmd', name: 'diagram' },
});

/** What Windows and Linux do not take in a file name, and the marks that turn text round. */
// eslint-disable-next-line no-control-regex
const NOT_IN_NAMES = /[\\/:*?"<>|\u0000-\u001f\u007f-\u009f\u200e\u200f\u202a-\u202e\u2066-\u2069]+/g;
const DEVICE_NAME = /^(?:con|prn|aux|nul|conin\$|conout\$|(?:com|lpt)[0-9¹²³])(?:\.|$)/i;

/** The chart's name as a plain file name: no folder, no dots in front. */
function plainName(name: string, otherwise: string): string {
  const plain = name.replace(NOT_IN_NAMES, ' ').replace(/\s+/g, ' ').replace(/^[. ]+|[. ]+$/g, '');
  return plain === '' || DEVICE_NAME.test(plain) ? otherwise : plain;
}

/** Main asks where and writes the file; the window never names a path. False: the person closed the dialog. */
export function createVisualSaver(deps: VisualSaverDeps): SaveVisual {
  return async ({ name, format, text }) => {
    const { title, filter, extension, name: otherwise } = FORMATS[format];
    const answer = await deps.showSaveDialog({
      title,
      buttonLabel: 'Save',
      defaultPath: path.join(deps.defaultDir(), `${plainName(name, otherwise)}.${extension}`),
      filters: [{ name: filter, extensions: [extension] }],
      properties: ['createDirectory', 'showOverwriteConfirmation'],
    });
    if (answer.canceled || !answer.filePath) return false;
    await deps.writeFile(answer.filePath, text);
    return true;
  };
}
