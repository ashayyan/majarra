import { createHash, randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import type { z } from 'zod';
import {
  BOARD_BYTES_MAX,
  BOARD_CONTENT_BYTES_MAX,
  BOARD_NAME_MAX,
  BOARD_TILES_MAX,
  BOARDS_MAX,
  type Board,
  type BoardChange,
  type BoardChangedPayload,
  type BoardContent,
  type BoardPlace,
  type BoardProblem,
  type BoardResponses,
  type BoardResult,
  type BoardTile,
  type BoardView,
  type boardRequestSchemas,
  type dataViewSchema,
} from '@majarra/shared';
import { inSavepoint } from '../store/bots.js';
import { firstFreePlace, settle } from './place.js';

/** Steps kept for each board, and their size together. */
export const BOARD_STEPS_MAX = 50;
export const BOARD_HISTORY_BYTES_MAX = 8_000_000;
/** How long a removed board can be restored. */
const RESTORE_DAYS = 30;
const CHATS_LISTED_MAX = 20;

export type DataView = z.output<typeof dataViewSchema>;
export type BoardListed = BoardResponses['board.list']['boards'][number];
export type BoardDone = BoardResponses['board.remove'];
export type BoardKeep = z.output<(typeof boardRequestSchemas)['board.keep']>;

export interface DrawInput {
  /** A name or an id. */
  readonly board: string;
  readonly tile: string;
  readonly content: BoardContent;
  /** Used for a new tile only. */
  readonly view?: DataView;
  /** The contentRev the bot has seen; a diagram or a note that exists needs it. */
  readonly basedOn?: number;
  readonly botId: string | null;
  readonly threadId: string | null;
}

/** Where a tile is, and what can bring it new data: the routine linked to it, or the chat it came from. */
export interface TileSource {
  readonly tileId: string;
  readonly boardId: string;
  readonly kind: BoardContent['kind'];
  readonly routineId: string | null;
  /** Null when the chat was deleted. */
  readonly threadId: string | null;
}

/** A board in short, without what its tiles hold. */
export interface BoardAbout {
  readonly name: string;
  readonly tiles: readonly string[];
  /** The bot and the chat that drew or kept something here last. Null for a board the person made. */
  readonly botId: string | null;
  readonly threadId: string | null;
}

/** `board` and `tile` are ids; `missing` names the columns the tile's view uses that the rows no longer have. */
export type DrawResult =
  | { readonly ok: true; readonly board: string; readonly tile: string; readonly made: 'board' | 'tile' | 'update'; readonly missing: string[] }
  | { readonly ok: false; readonly why: DrawRefusal }
  | { readonly ok: false; readonly why: 'changed'; readonly current: BoardContent; readonly contentRev: number };
type DrawRefusal = 'full' | 'too_large' | 'other_kind' | 'removed';

type Actor = 'person' | 'bot';

interface BoardRow {
  id: string;
  name: string;
  rev: number;
  deleted_at: string | null;
}

interface TileRow {
  id: string;
  name: string;
  name_key: string;
  kind: BoardContent['kind'];
  content_json: string;
  content_rev: number;
  view_json: string;
  x: number;
  y: number;
  w: number;
  h: number;
  changed_by: Actor;
  bot_id: string | null;
  thread_id: string | null;
  routine_id: string | null;
  content_at: string;
  created_at: string;
}

interface ContentValue {
  readonly content: BoardContent;
  readonly by: Actor;
  readonly botId: string | null;
  readonly threadId: string | null;
  readonly at: string;
}

interface TileValue extends ContentValue {
  readonly name: string;
  readonly contentRev: number;
  readonly view: BoardView;
  readonly place: BoardPlace;
  readonly routineId: string | null;
  readonly createdAt: string;
}

/**
 * One field and the value to give it. Writing one answers the same shape with the value that was
 * there, so a step holds only what each field was, and undo and redo are the same swap. `now` marks
 * the content the step left behind: when something else is there, someone has changed it since.
 */
type Patch =
  | { readonly field: 'board'; readonly value: string }
  | { readonly field: 'place'; readonly tileId: string; readonly value: BoardPlace }
  | { readonly field: 'view'; readonly tileId: string; readonly value: BoardView }
  | { readonly field: 'name'; readonly tileId: string; readonly value: string }
  | { readonly field: 'routine'; readonly tileId: string; readonly value: string | null }
  | { readonly field: 'content'; readonly tileId: string; readonly value: ContentValue; readonly now?: string }
  /** The whole tile; null: there is none. */
  | { readonly field: 'tile'; readonly tileId: string; readonly value: TileValue | null };

interface StepRow {
  seq: number;
  patches_json: string;
}

/** Ends the write: everything in it is rolled back and the caller gets the reason. */
class Refused extends Error {
  constructor(readonly problem: BoardProblem | DrawRefusal) {
    super(problem);
  }
}

const UUID = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
/** The patches of the step that says a bot made the board: there is nothing to take back, and it is never trimmed. */
const MADE = '[]';
const TABLE_VIEW: DataView = { as: 'table', x: null, y: [], stacked: false, filters: [], sort: null };

const cleanName = (name: string): string => name.trim().replace(/\s+/g, ' ');
/** What two board or tile names are compared by. */
export const boardNameKey = (name: string): string => cleanName(name).toLocaleLowerCase('en');
const mark = (contentJson: string): string => createHash('sha256').update(contentJson).digest('base64url');
const placeOf = (r: TileRow): BoardPlace => ({ x: r.x, y: r.y, w: r.w, h: r.h });
const contentOf = (r: TileRow): ContentValue => ({
  content: JSON.parse(r.content_json) as BoardContent,
  by: r.changed_by,
  botId: r.bot_id,
  threadId: r.thread_id,
  at: r.content_at,
});

/** The view as it is stored, or null when it belongs to another kind of tile. */
function fittingView(kind: BoardContent['kind'], view: BoardView = {}): BoardView | null {
  if (Object.keys(view).length === 0) return kind === 'data' ? TABLE_VIEW : {};
  const fits = 'as' in view ? kind === 'data' : kind === 'diagram';
  return fits ? view : null;
}

function lostColumns(content: BoardContent, view: BoardView): string[] {
  if (content.kind !== 'data' || !('as' in view)) return [];
  const used = [view.x, ...view.y, ...view.filters.map((f) => f.column), view.sort?.column];
  return [...new Set(used.filter((c) => typeof c === 'string'))].filter((c) => !content.columns.includes(c));
}

/** The words undo shows for a change to a tile. */
function changeLabel(change: BoardChange, tile: TileRow | undefined): string {
  const name = change.op === 'add' ? change.name : (tile?.name ?? '');
  switch (change.op) {
    case 'place':
      return `${change.place.w !== tile?.w || change.place.h !== tile.h ? 'Resize' : 'Move'} ${name}`;
    case 'view':
      return `Change ${name}`;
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
  }
}

const andMore = (label: string, more: number): string => (more > 0 ? `${label} and ${String(more)} more` : label);

/**
 * Boards (tables board, board_tile and board_step, v61). A tile has three parts with different
 * owners: a bot's draw writes its content and nothing else, while its view, name, place and routine
 * are the person's. Names match without case or spacing. Every change of the person's is one step
 * they can undo; a bot's update is kept as a step too, so a tile's last version can be put back.
 */
export class BoardStore {
  readonly #db: DatabaseSync;
  readonly #now: () => Date;
  readonly #newId: () => string;
  readonly #onChange: ((event: BoardChangedPayload) => void) | undefined;
  /** The time of the write that runs: everything it writes carries the same one. */
  #at = '';

  constructor(options: { db: DatabaseSync; now?: () => Date; newId?: () => string; onChange?: (event: BoardChangedPayload) => void }) {
    this.#db = options.db;
    this.#now = options.now ?? (() => new Date());
    this.#newId = options.newId ?? randomUUID;
    this.#onChange = options.onChange;
  }

  /** The boards, the newest change first. */
  list(): BoardListed[] {
    const rows = this.#db
      .prepare(
        `SELECT id, name, updated_at, (SELECT count(*) FROM board_tile t WHERE t.board_id = b.id) AS tiles,
                EXISTS (SELECT 1 FROM board_tile t WHERE t.board_id = b.id AND t.changed_by = 'bot' AND t.content_at = b.updated_at) AS by_bot
         FROM board b WHERE deleted_at IS NULL ORDER BY updated_at DESC, name_key`,
      )
      .all() as { id: string; name: string; updated_at: string; tiles: number; by_bot: number }[];
    const chats = this.#db.prepare(
      `SELECT t.thread_id AS id FROM board_tile t JOIN thread c ON c.id = t.thread_id AND c.deleted_at IS NULL
       WHERE t.board_id = ? GROUP BY t.thread_id ORDER BY max(t.content_at) DESC LIMIT ?`,
    );
    return rows.map((r) => ({
      id: r.id,
      name: r.name,
      tiles: r.tiles,
      updatedAt: r.updated_at,
      changedBy: r.by_bot === 1 ? 'bot' : 'person',
      threadIds: (chats.all(r.id, CHATS_LISTED_MAX) as { id: string }[]).map((c) => c.id),
    }));
  }

  /** The removed boards that can still be restored, the last one removed first. */
  removed(): { id: string; name: string }[] {
    const rows = this.#db.prepare('SELECT id, name FROM board WHERE deleted_at IS NOT NULL ORDER BY deleted_at DESC LIMIT ?').all(BOARDS_MAX) as { id: string; name: string }[];
    return rows.map((r) => ({ id: r.id, name: r.name }));
  }

  get(boardId: string): Board | null {
    const board = this.#board(boardId);
    if (!board) return null;
    const versions = this.#versions(boardId);
    const chat = this.#db.prepare('SELECT id FROM thread WHERE id = ? AND deleted_at IS NULL');
    const chatOf = (r: TileRow): string | null => (chat.get(r.thread_id) as { id: string } | undefined)?.id ?? null;
    const label = (undone: 0 | 1): string | null => {
      const row = this.#db
        .prepare(`SELECT label FROM board_step WHERE board_id = ? AND actor = 'person' AND undone = ? ORDER BY seq ${undone === 0 ? 'DESC' : 'ASC'} LIMIT 1`)
        .get(boardId, undone) as { label: string } | undefined;
      return row?.label ?? null;
    };
    return {
      id: board.id,
      name: board.name,
      rev: board.rev,
      tiles: this.#tiles(boardId).map((r): BoardTile => ({
        id: r.id,
        name: r.name,
        content: JSON.parse(r.content_json) as BoardContent,
        view: JSON.parse(r.view_json) as BoardView,
        place: placeOf(r),
        contentRev: r.content_rev,
        changedBy: r.changed_by,
        botId: r.bot_id,
        threadId: chatOf(r),
        routineId: r.routine_id,
        contentAt: r.content_at,
        canRefresh: r.kind !== 'sheet' && (r.routine_id !== null || chatOf(r) !== null),
        canPutBack: versions.get(r.id)?.has(mark(r.content_json)) ?? false,
      })),
      undo: label(0),
      redo: label(1),
    };
  }

  find(nameOrId: string): Board | null {
    const board = this.#named(nameOrId);
    return board ? this.get(board.id) : null;
  }

  /** Where each of these tiles is, in the order asked. One that is not on a board now is left out. */
  sources(tileIds: readonly string[]): TileSource[] {
    const rows = this.#db
      .prepare(
        `SELECT t.id, t.board_id, t.kind, t.routine_id, c.id AS thread_id FROM json_each(?) asked
         JOIN board_tile t ON t.id = asked.value
         JOIN board b ON b.id = t.board_id AND b.deleted_at IS NULL
         LEFT JOIN thread c ON c.id = t.thread_id AND c.deleted_at IS NULL
         ORDER BY asked.key`,
      )
      .all(JSON.stringify(tileIds)) as unknown as (Pick<TileRow, 'id' | 'kind' | 'routine_id' | 'thread_id'> & { board_id: string })[];
    return rows.map((r) => ({ tileId: r.id, boardId: r.board_id, kind: r.kind, routineId: r.routine_id, threadId: r.thread_id }));
  }

  about(boardId: string): BoardAbout | null {
    const board = this.#board(boardId);
    if (!board) return null;
    const rows = this.#db.prepare('SELECT name FROM board_tile WHERE board_id = ? ORDER BY y, x, created_at, id').all(boardId) as { name: string }[];
    const last = this.#db
      .prepare(
        `SELECT bot_id, thread_id FROM board_tile WHERE board_id = ?1 AND (bot_id IS NOT NULL OR thread_id IS NOT NULL)
           AND EXISTS (SELECT 1 FROM board_step WHERE board_id = ?1 AND actor = 'bot' AND patches_json = '${MADE}') ORDER BY content_at DESC LIMIT 1`,
      )
      .get(boardId) as { bot_id: string | null; thread_id: string | null } | undefined;
    return { name: board.name, tiles: rows.map((r) => r.name), botId: last?.bot_id ?? null, threadId: last?.thread_id ?? null };
  }

  create(name: string): BoardResult {
    return this.#write('person', null, () => {
      if (this.#nameTaken(name)) throw new Refused('name_taken');
      return this.#touch(this.#insertBoard(name));
    });
  }

  rename(boardId: string, name: string): BoardResult {
    return this.#write('person', null, () => {
      this.#live(boardId);
      return this.#step(boardId, 'person', 'Rename the board', [this.#put(boardId, { field: 'board', value: name })]);
    });
  }

  remove(boardId: string): BoardDone {
    return this.#done(() => {
      this.#live(boardId);
      this.#db.prepare('UPDATE board SET deleted_at = ? WHERE id = ?').run(this.#at, boardId);
      return { boardId };
    });
  }

  /** Puts a removed board back. When its name was taken since, it gets a number. */
  restore(boardId: string): BoardDone {
    return this.#done(() => {
      const row = this.#db.prepare('SELECT id, name, rev, deleted_at FROM board WHERE id = ?').get(boardId) as BoardRow | undefined;
      if (!row) throw new Refused('gone');
      if (row.deleted_at === null) throw new Refused('nothing');
      this.#roomForBoard();
      const name = this.#freeName(row.name, (n) => this.#nameTaken(n));
      this.#db.prepare('UPDATE board SET deleted_at = NULL, name = ?, name_key = ? WHERE id = ?').run(name, boardNameKey(name), boardId);
      return { boardId };
    });
  }

  /** The person's Keep: new tiles on a board, or new content for the one tile named by `over`. */
  keep(input: BoardKeep): BoardResult {
    let tileIds: string[] = [];
    const result = this.#write('person', input.threadId, () => {
      const boardId = 'id' in input.board ? this.#live(input.board.id).id : (this.#named(input.board.name)?.id ?? this.#insertBoard(input.board.name));
      const threadId = this.#here('thread', input.threadId);
      const source = { by: 'person' as const, threadId, botId: this.#botOf(threadId), at: this.#at };
      const [first] = input.tiles;
      if (input.over !== undefined && first) {
        const tile = this.#tile(boardId, input.over);
        if (tile.kind !== first.content.kind) throw new Refused('nothing');
        tileIds = [tile.id];
        const patch = this.#update(boardId, tile, { ...source, ...(threadId === null && { threadId: tile.thread_id, botId: tile.bot_id }), content: first.content });
        return this.#step(boardId, 'person', `Update ${tile.name}`, [patch], tile.id);
      }
      const patches = input.tiles.map((t) => this.#add(boardId, t, source));
      tileIds = patches.map((p) => p.tileId);
      return this.#step(boardId, 'person', andMore(`Keep ${first?.name ?? ''}`, input.tiles.length - 1), patches, tileIds[0]);
    });
    return result.ok ? { ...result, tileIds } : result;
  }

  /** The person's changes, in order: one step, all or nothing. */
  change(boardId: string, changes: readonly BoardChange[]): BoardResult {
    return this.#write('person', null, () => {
      this.#live(boardId);
      const [first] = changes;
      const target = (c: BoardChange | undefined) => (c && c.op !== 'add' ? this.#tile(boardId, c.tileId) : undefined);
      // A move sends the tiles it pushed aside as well: the step is named after the one that was moved.
      const more = changes.every((c) => c.op === 'place') ? 0 : changes.length - 1;
      const label = first ? andMore(changeLabel(first, target(first)), more) : '';
      const patches = changes.map((c) => this.#change(boardId, c));
      const placed = changes.filter((c) => c.op === 'place').map((c) => c.tileId);
      const added = patches.filter((p) => p?.field === 'tile' && p.value === null).map((p) => (p as { tileId: string }).tileId);
      const touched = [...placed, ...added];
      return this.#step(boardId, 'person', label, [...patches, ...this.#settle(boardId, touched)], changes.length === 1 && first?.op !== 'add' ? first?.tileId : added[0]);
    });
  }

  /** A bot's draw: makes the board or the tile when it is not there, else writes the tile's content only. */
  draw(input: DrawInput): DrawResult {
    const result = this.#attempt('bot', input.threadId, (): { boardId: string; tileId?: string; rev?: number; answer: DrawResult } => {
      const known = this.#named(input.board);
      if (!known && UUID.test(input.board)) throw new Refused('removed');
      const boardId = known?.id ?? this.#insertBoard(input.board);
      if (!known) this.#record(boardId, 'bot', `Make ${input.board}`, []);
      const row = this.#tiles(boardId).find((t) => t.id === input.tile || t.name_key === boardNameKey(input.tile));
      const source = { by: 'bot' as const, botId: this.#here('bot', input.botId), threadId: this.#here('thread', input.threadId), at: this.#at };
      if (!row) {
        if (UUID.test(input.tile)) throw new Refused('removed');
        const { tileId } = this.#add(boardId, { name: input.tile, content: input.content, view: input.view }, source);
        const missing = input.view ? lostColumns(input.content, input.view) : [];
        return { ...this.#touch(boardId), tileId, answer: { ok: true, board: boardId, tile: tileId, made: known ? 'tile' : 'board', missing } };
      }
      if (row.kind !== input.content.kind) throw new Refused('other_kind');
      if ((row.kind === 'diagram' || row.kind === 'note') && input.basedOn !== row.content_rev) {
        return { boardId, answer: { ok: false, why: 'changed', current: JSON.parse(row.content_json) as BoardContent, contentRev: row.content_rev } };
      }
      const patch = this.#update(boardId, row, { ...source, botId: source.botId ?? row.bot_id, threadId: source.threadId ?? row.thread_id, content: input.content });
      if (patch) this.#record(boardId, 'bot', `Update ${row.name}`, [patch]);
      const missing = lostColumns(input.content, JSON.parse(row.view_json) as BoardView);
      return { ...this.#touch(boardId), tileId: row.id, answer: { ok: true, board: boardId, tile: row.id, made: 'update', missing } };
    });
    // Nothing above refuses with one of the person's problems.
    return 'answer' in result ? result.answer : { ok: false, why: result.problem as DrawRefusal };
  }

  /**
   * Takes back the person's newest step, never a bot's. With `tileId` it puts that tile's content
   * back to what it was before its last update, whoever made it, as a new step of the person's.
   */
  undo(boardId: string, options: { tileId?: string; force?: boolean } = {}): BoardResult {
    const { tileId } = options;
    if (tileId === undefined) return this.#turn(boardId, 1, options.force === true);
    return this.#write('person', null, () => {
      this.#live(boardId);
      const tile = this.#tile(boardId, tileId);
      const last = this.#lastVersion(boardId, tile);
      if (!last) throw new Refused('nothing');
      return this.#step(boardId, 'person', `Put back ${tile.name}`, [this.#put(boardId, { field: 'content', tileId, value: last })], tileId);
    });
  }

  redo(boardId: string): BoardResult {
    return this.#turn(boardId, 0, false);
  }

  /** Erases the boards removed over 30 days ago and answers their ids. Called at start. */
  prune(): string[] {
    const before = new Date(this.#now().getTime() - RESTORE_DAYS * 24 * 60 * 60 * 1000).toISOString();
    return (this.#db.prepare('DELETE FROM board WHERE deleted_at < ? RETURNING id').all(before) as { id: string }[]).map((r) => r.id);
  }

  // ------------------------------------------------------------------ writing

  /** Runs one write as a whole. A refusal rolls it back; a write that touched the board is told to onChange. */
  #attempt<T extends { boardId: string; tileId?: string | undefined; rev?: number }>(by: Actor, threadId: string | null, work: () => T): T | { ok: false; problem: BoardProblem | DrawRefusal } {
    let out: T;
    this.#at = this.#now().toISOString();
    try {
      out = inSavepoint(this.#db, () => {
        const done = work();
        this.#checkSize(done.boardId);
        return done;
      });
    } catch (error) {
      if (error instanceof Refused) return { ok: false, problem: error.problem };
      throw error;
    }
    if (out.rev !== undefined) this.#onChange?.({ boardId: out.boardId, rev: out.rev, by, threadId, tileId: out.tileId ?? null });
    return out;
  }

  #write(by: Actor, threadId: string | null, work: () => { boardId: string; tileId?: string | undefined; rev?: number }): BoardResult {
    const out = this.#attempt(by, threadId, work);
    // The person's writes never refuse with one of a draw's reasons.
    if ('problem' in out) return { ok: false, problem: out.problem as BoardProblem };
    const board = this.get(out.boardId);
    return board ? { ok: true, board } : { ok: false, problem: 'gone' };
  }

  #done(work: () => { boardId: string }): BoardDone {
    const out = this.#attempt('person', null, () => {
      const { boardId } = work();
      return this.#touch(boardId);
    });
    return 'problem' in out ? { ok: false, problem: out.problem as BoardProblem } : { ok: true };
  }

  #touch(boardId: string): { boardId: string; rev: number } {
    const { rev } = this.#db.prepare('UPDATE board SET rev = rev + 1, updated_at = ? WHERE id = ? RETURNING rev').get(this.#at, boardId) as { rev: number };
    return { boardId, rev };
  }

  /** Records what a write changed. One that changed nothing leaves no step. */
  #step(boardId: string, actor: Actor, label: string, written: readonly (Patch | null)[], tileId?: string): { boardId: string; tileId?: string | undefined; rev?: number } {
    const patches = written.filter((p) => p !== null);
    if (patches.length === 0) return { boardId };
    this.#record(boardId, actor, label, patches);
    return { ...this.#touch(boardId), tileId };
  }

  #record(boardId: string, actor: Actor, label: string, patches: readonly Patch[]): void {
    if (actor === 'person') this.#db.prepare('DELETE FROM board_step WHERE board_id = ? AND undone = 1').run(boardId);
    this.#db.prepare('INSERT INTO board_step (board_id, actor, label, patches_json, at) VALUES (?, ?, ?, ?, ?)').run(boardId, actor, label, JSON.stringify(patches), this.#at);
    this.#trim(boardId);
  }

  #trim(boardId: string): void {
    this.#db
      .prepare(
        `DELETE FROM board_step WHERE seq IN (
           SELECT seq FROM (SELECT seq, row_number() OVER newest AS n, sum(octet_length(patches_json)) OVER newest AS bytes
                            FROM board_step WHERE board_id = ? AND patches_json <> '${MADE}' WINDOW newest AS (ORDER BY seq DESC))
           WHERE n > ? OR bytes > ?)`,
      )
      .run(boardId, BOARD_STEPS_MAX, BOARD_HISTORY_BYTES_MAX);
  }

  /** Undo (to 1) or redo (to 0): swaps what the step holds with what is there now. A name that was taken since gets a number. */
  #turn(boardId: string, to: 0 | 1, force: boolean): BoardResult {
    return this.#write('person', null, () => {
      this.#live(boardId);
      const step = this.#db
        .prepare(`SELECT seq, patches_json FROM board_step WHERE board_id = ? AND actor = 'person' AND undone = ? ORDER BY seq ${to === 1 ? 'DESC' : 'ASC'} LIMIT 1`)
        .get(boardId, 1 - to) as StepRow | undefined;
      if (!step) throw new Refused('nothing');
      const was = (JSON.parse(step.patches_json) as Patch[]).reverse();
      const swapped = was.map((patch) => {
        if (patch.field === 'board') return this.#put(boardId, { ...patch, value: this.#freeName(patch.value, (n) => this.#nameTaken(n, boardId)) });
        if (patch.field === 'name') return this.#put(boardId, { ...patch, value: this.#freeName(patch.value, (n) => this.#tileNamed(boardId, n, patch.tileId)) });
        if (patch.field === 'content' && !force && mark(this.#tile(boardId, patch.tileId).content_json) !== patch.now) throw new Refused('changed');
        return this.#put(boardId, patch);
      });
      const back = was.flatMap((p) => ((p.field === 'tile' && p.value !== null) || p.field === 'place' ? [p.tileId] : []));
      const patches = [...swapped, ...this.#settle(boardId, back)].filter((p) => p !== null);
      this.#db.prepare('UPDATE board_step SET undone = ?, patches_json = ? WHERE seq = ?').run(to, JSON.stringify(patches), step.seq);
      this.#trim(boardId);
      const tiles = new Set(was.flatMap((p) => (p.field === 'board' ? [] : [p.tileId])));
      return { ...this.#touch(boardId), tileId: tiles.size === 1 ? [...tiles][0] : undefined };
    });
  }

  #change(boardId: string, change: BoardChange): Patch | null {
    if (change.op === 'add') return this.#add(boardId, change, { by: 'person', botId: null, threadId: null, at: this.#at });
    const { tileId } = change;
    const tile = this.#tile(boardId, tileId);
    switch (change.op) {
      case 'place':
        return this.#put(boardId, { field: 'place', tileId, value: change.place });
      case 'view': {
        const value = fittingView(tile.kind, change.view);
        if (!value) throw new Refused('nothing');
        return this.#put(boardId, { field: 'view', tileId, value });
      }
      case 'name':
        return this.#put(boardId, { field: 'name', tileId, value: change.name });
      case 'routine':
        if (change.routineId !== null && this.#here('routine', change.routineId) === null) throw new Refused('gone');
        return this.#put(boardId, { field: 'routine', tileId, value: change.routineId });
      case 'remove':
        return this.#put(boardId, { field: 'tile', tileId, value: null });
      case 'content':
        if (change.content.kind !== tile.kind) throw new Refused('nothing');
        if (change.contentRev !== tile.content_rev) throw new Refused('changed');
        if (JSON.stringify(change.content) === tile.content_json) return null;
        return this.#put(boardId, { field: 'content', tileId, value: { content: change.content, by: 'person', botId: tile.bot_id, threadId: tile.thread_id, at: this.#at } });
    }
  }

  #add(
    boardId: string,
    tile: { name: string; content: BoardContent; view?: BoardView | undefined; place?: BoardPlace | undefined },
    source: Omit<ContentValue, 'content'>,
  ): Extract<Patch, { field: 'tile' }> {
    const view = fittingView(tile.content.kind, tile.view);
    if (!view) throw new Refused('nothing');
    const tileId = this.#newId();
    this.#insertTile(boardId, tileId, {
      ...source,
      name: tile.name,
      content: tile.content,
      contentRev: 0,
      view,
      place: tile.place ?? firstFreePlace(this.#tiles(boardId).map(placeOf), tile.content.kind),
      routineId: null,
      createdAt: source.at,
    });
    return { field: 'tile', tileId, value: null };
  }

  /** New content for a tile. The same content again only counts as fresh. */
  #update(boardId: string, tile: TileRow, value: ContentValue): Patch | null {
    if (JSON.stringify(value.content) !== tile.content_json) return this.#put(boardId, { field: 'content', tileId: tile.id, value });
    this.#db
      .prepare('UPDATE board_tile SET changed_by = ?, bot_id = ?, thread_id = ?, content_at = ? WHERE id = ?')
      .run(value.by, value.botId, value.threadId, value.at, tile.id);
    return null;
  }

  #settle(boardId: string, first: readonly string[]): (Patch | null)[] {
    if (first.length === 0) return [];
    const tiles = this.#tiles(boardId).map((t) => ({ id: t.id, place: placeOf(t) }));
    return settle(tiles, new Set(first)).map((t) => this.#put(boardId, { field: 'place', tileId: t.id, value: t.place }));
  }

  /** Writes one field and answers what was there, or null when that is the same. */
  #put(boardId: string, patch: Patch): Patch | null {
    if (patch.field === 'board') {
      const was = this.#live(boardId).name;
      const name = cleanName(patch.value);
      if (name === was) return null;
      if (this.#nameTaken(name, boardId)) throw new Refused('name_taken');
      this.#db.prepare('UPDATE board SET name = ?, name_key = ? WHERE id = ?').run(name, boardNameKey(name), boardId);
      return { field: 'board', value: was };
    }
    const { tileId } = patch;
    if (patch.field === 'tile' && patch.value !== null) {
      this.#insertTile(boardId, tileId, patch.value);
      return { field: 'tile', tileId, value: null };
    }
    const tile = this.#tile(boardId, tileId);
    switch (patch.field) {
      case 'tile':
        this.#db.prepare('DELETE FROM board_tile WHERE id = ?').run(tileId);
        return {
          field: 'tile',
          tileId,
          value: {
            ...contentOf(tile),
            name: tile.name,
            contentRev: tile.content_rev,
            view: JSON.parse(tile.view_json) as BoardView,
            place: placeOf(tile),
            routineId: tile.routine_id,
            createdAt: tile.created_at,
          },
        };
      case 'place': {
        const { x, y, w, h } = patch.value;
        if (x === tile.x && y === tile.y && w === tile.w && h === tile.h) return null;
        this.#db.prepare('UPDATE board_tile SET x = ?, y = ?, w = ?, h = ? WHERE id = ?').run(x, y, w, h, tileId);
        return { field: 'place', tileId, value: placeOf(tile) };
      }
      case 'view': {
        const json = JSON.stringify(patch.value);
        if (json === tile.view_json) return null;
        this.#db.prepare('UPDATE board_tile SET view_json = ? WHERE id = ?').run(json, tileId);
        return { field: 'view', tileId, value: JSON.parse(tile.view_json) as BoardView };
      }
      case 'name': {
        const name = cleanName(patch.value);
        if (name === tile.name) return null;
        if (this.#tileNamed(boardId, name, tileId)) throw new Refused('name_taken');
        this.#db.prepare('UPDATE board_tile SET name = ?, name_key = ? WHERE id = ?').run(name, boardNameKey(name), tileId);
        return { field: 'name', tileId, value: tile.name };
      }
      case 'routine':
        if (patch.value === tile.routine_id) return null;
        this.#db.prepare('UPDATE board_tile SET routine_id = ? WHERE id = ?').run(this.#here('routine', patch.value), tileId);
        return { field: 'routine', tileId, value: tile.routine_id };
      case 'content': {
        const { content, by, botId, threadId, at } = patch.value;
        const json = this.#contentJson(content);
        this.#db
          .prepare('UPDATE board_tile SET content_json = ?, content_rev = content_rev + 1, changed_by = ?, bot_id = ?, thread_id = ?, content_at = ? WHERE id = ?')
          .run(json, by, this.#here('bot', botId), this.#here('thread', threadId), at, tileId);
        return { field: 'content', tileId, now: mark(json), value: contentOf(tile) };
      }
    }
  }

  #insertBoard(name: string): string {
    this.#roomForBoard();
    const id = this.#newId();
    const at = this.#at;
    this.#db.prepare('INSERT INTO board (id, name, name_key, created_at, updated_at) VALUES (?, ?, ?, ?, ?)').run(id, cleanName(name), boardNameKey(name), at, at);
    return id;
  }

  /** A tile whose name was taken since gets a number, and a bot, chat or routine that is gone is left out. */
  #insertTile(boardId: string, tileId: string, tile: TileValue): void {
    const name = this.#freeName(tile.name, (n) => this.#tileNamed(boardId, n, tileId));
    const { x, y, w, h } = tile.place;
    this.#db
      .prepare(
        `INSERT INTO board_tile (id, board_id, name, name_key, kind, content_json, content_rev, view_json, x, y, w, h,
                                 changed_by, bot_id, thread_id, routine_id, content_at, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        tileId, boardId, name, boardNameKey(name), tile.content.kind, this.#contentJson(tile.content), tile.contentRev, JSON.stringify(tile.view), x, y, w, h,
        tile.by, this.#here('bot', tile.botId), this.#here('thread', tile.threadId), this.#here('routine', tile.routineId), tile.at, tile.createdAt,
      );
  }

  // ------------------------------------------------------------------ reading

  #board(id: string): BoardRow | undefined {
    return this.#db.prepare('SELECT id, name, rev, deleted_at FROM board WHERE id = ? AND deleted_at IS NULL').get(id) as BoardRow | undefined;
  }

  #live(id: string): BoardRow {
    const board = this.#board(id);
    if (!board) throw new Refused('gone');
    return board;
  }

  #named(nameOrId: string): BoardRow | undefined {
    return (
      this.#board(nameOrId) ??
      (this.#db.prepare('SELECT id, name, rev, deleted_at FROM board WHERE name_key = ? AND deleted_at IS NULL').get(boardNameKey(nameOrId)) as BoardRow | undefined)
    );
  }

  /** The board's tiles in reading order. */
  #tiles(boardId: string): TileRow[] {
    return this.#db.prepare('SELECT * FROM board_tile WHERE board_id = ? ORDER BY y, x, created_at, id').all(boardId) as unknown as TileRow[];
  }

  /** Whether another tile of the board has this name. */
  #tileNamed(boardId: string, name: string, tileId: string): boolean {
    return this.#db.prepare('SELECT 1 FROM board_tile WHERE board_id = ? AND name_key = ? AND id <> ?').get(boardId, boardNameKey(name), tileId) !== undefined;
  }

  #tile(boardId: string, tileId: string): TileRow {
    const tile = this.#db.prepare('SELECT * FROM board_tile WHERE id = ? AND board_id = ?').get(tileId, boardId) as unknown as TileRow | undefined;
    if (!tile) throw new Refused('gone');
    return tile;
  }

  /** For each tile, the marks of the contents that a step knows an earlier version of. */
  #versions(boardId: string): Map<string, Set<string>> {
    const rows = this.#db
      .prepare(
        `SELECT p.value ->> '$.tileId' AS tile, p.value ->> '$.now' AS now
         FROM board_step s, json_each(s.patches_json) p WHERE s.board_id = ? AND p.value ->> '$.field' = 'content'`,
      )
      .all(boardId) as { tile: string; now: string }[];
    const versions = new Map<string, Set<string>>();
    for (const r of rows) versions.set(r.tile, (versions.get(r.tile) ?? new Set()).add(r.now));
    return versions;
  }

  /** The tile's content from before its last update, or null when no step has it. */
  #lastVersion(boardId: string, tile: TileRow): ContentValue | null {
    const now = mark(tile.content_json);
    for (const row of this.#db.prepare('SELECT seq, patches_json FROM board_step WHERE board_id = ? ORDER BY seq DESC').iterate(boardId)) {
      const patches = JSON.parse((row as unknown as StepRow).patches_json) as Patch[];
      const patch = patches.findLast((p) => p.field === 'content' && p.tileId === tile.id && p.now === now);
      if (patch?.field === 'content') return patch.value;
    }
    return null;
  }

  // ------------------------------------------------------------------ checks

  #nameTaken(name: string, except?: string): boolean {
    const board = this.#db.prepare('SELECT id FROM board WHERE name_key = ? AND deleted_at IS NULL').get(boardNameKey(name)) as { id: string } | undefined;
    return board !== undefined && board.id !== except;
  }

  #freeName(wanted: string, taken: (name: string) => boolean): string {
    const name = cleanName(wanted);
    if (!taken(name)) return name;
    const base = name.replace(/ \(\d{1,3}\)$/, '');
    for (let n = 2; ; n++) {
      const suffix = ` (${String(n)})`;
      const next = `${base.slice(0, BOARD_NAME_MAX - suffix.length).trimEnd()}${suffix}`;
      if (!taken(next)) return next;
    }
  }

  #here(table: 'bot' | 'thread' | 'routine', id: string | null): string | null {
    return id !== null && this.#db.prepare(`SELECT 1 FROM ${table} WHERE id = ?`).get(id) !== undefined ? id : null;
  }

  #botOf(threadId: string | null): string | null {
    if (threadId === null) return null;
    return (this.#db.prepare('SELECT bot_id FROM thread WHERE id = ?').get(threadId) as { bot_id: string | null } | undefined)?.bot_id ?? null;
  }

  #roomForBoard(): void {
    const { n } = this.#db.prepare('SELECT count(*) AS n FROM board WHERE deleted_at IS NULL').get() as { n: number };
    if (n >= BOARDS_MAX) throw new Refused('full');
  }

  #contentJson(content: BoardContent): string {
    const json = JSON.stringify(content);
    if (Buffer.byteLength(json) > BOARD_CONTENT_BYTES_MAX) throw new Refused('too_large');
    return json;
  }

  #checkSize(boardId: string): void {
    const { tiles, bytes } = this.#db
      .prepare('SELECT count(*) AS tiles, coalesce(sum(octet_length(content_json)), 0) AS bytes FROM board_tile WHERE board_id = ?')
      .get(boardId) as { tiles: number; bytes: number };
    if (tiles > BOARD_TILES_MAX) throw new Refused('full');
    if (bytes > BOARD_BYTES_MAX) throw new Refused('too_large');
  }
}
