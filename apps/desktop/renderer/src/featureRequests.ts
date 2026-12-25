/**
 * Requests of the channels for God mode's report, Orchestra, Boards, Sheets, the Library, chat
 * essentials and what models can do (2026-12-24); BridgeRequests extends this. The renderer has no
 * dependency on @majarra/shared, so they mirror god-mode.ts, team-live.ts, board.ts, sheets.ts,
 * library.ts, chat-essentials.ts and model-tools.ts there. A field main fills in is optional here.
 * Answers stay unknown: each screen reads its own.
 */
import type { BotEngineChoice, BotFallbackView, DocumentWordsView } from './bridge';
import type { TeamEffort } from './teams/model';

type Nothing = Record<string, never>;

/** The person read the notice about a pasted secret and wants the words sent as they are. */
export interface SecretOk {
  secretOk?: true;
}

/** Where God mode works: this PC, or a computer from machine.list. */
export type GodModeTarget = { kind: 'pc' } | { kind: 'machine'; machineId: string };

export interface TeamDraftRole {
  id: string;
  kind: 'planner' | 'builder' | 'executor' | 'reviewer' | 'researcher' | 'merger' | 'sidekick' | 'custom';
  label: string;
  /** What it does, in the person's words; null: what its kind says. */
  part: string | null;
  /** null: the chat's own bot. */
  botId: string | null;
  engine: BotEngineChoice;
  model: string | null;
  effort: TeamEffort | null;
  /** The step it works in; the same number is side by side; null only for the sidekick. */
  stage: number | null;
  reviews: { sendBacks: number } | null;
  backups: BotFallbackView[];
  capUsd: number | null;
  minutes: number | null;
}
export interface TeamDraft {
  id?: string;
  name: string;
  botId: string;
  style: 'work' | 'compare';
  quick: boolean;
  asks: number;
  roles: TeamDraftRole[];
}

export type BoardDiagram = {
  kind: 'diagram';
  direction?: 'down' | 'right';
  nodes: { id: string; label: string; shape?: 'box' | 'round' | 'decision' | 'circle' | 'store'; group?: string }[];
  links: { from: string; to: string; label?: string; line?: 'solid' | 'dashed' | 'thick'; arrow?: 'end' | 'both' | 'none' }[];
};
export type BoardNote = { kind: 'note'; text: string };
export type BoardContent =
  | { kind: 'data'; columns: string[]; rows: (string | number | null)[][] }
  | { kind: 'numbers'; items: { label: string; value: string; change?: string }[] }
  | BoardDiagram
  | BoardNote
  | { kind: 'page'; html: string }
  | { kind: 'sheet'; libraryId: string; sheet?: string; range?: string };
export type BoardView =
  | {
      as: 'table' | 'line' | 'bar' | 'area' | 'pie' | 'scatter';
      x: string | null;
      y: string[];
      stacked: boolean;
      filters: { column: string; op: 'is' | 'is_not' | 'contains' | 'over' | 'under'; value: string }[];
      sort: { column: string; direction: 'asc' | 'desc' } | null;
    }
  | { at: Record<string, { x: number; y: number }> }
  | Nothing;
export interface BoardPlace {
  x: number;
  y: number;
  w: number;
  h: number;
}
export type BoardChange =
  | { op: 'place'; tileId: string; place: BoardPlace }
  | { op: 'view'; tileId: string; view: BoardView }
  | { op: 'name'; tileId: string; name: string }
  | { op: 'remove'; tileId: string }
  | { op: 'routine'; tileId: string; routineId: string | null }
  | { op: 'content'; tileId: string; contentRev: number; content: BoardDiagram | BoardNote }
  | { op: 'add'; name: string; content: BoardContent; view?: BoardView; place?: BoardPlace };

/** What goes in a cell. A string is always text; a formula is { f } without the equals sign. */
export type CellIn = string | number | boolean | null | { f: string };
type SheetAxis = 'row' | 'col';
export type SheetOp =
  | { op: 'set'; sheet: string; cells: { at: string; v: CellIn }[] }
  | { op: 'append'; sheet: string; rows: CellIn[][] }
  | { op: 'insert' | 'delete'; sheet: string; axis: SheetAxis; at: number; count: number }
  | { op: 'move'; sheet: string; axis: SheetAxis; from: number; count: number; to: number }
  /** row: any row of the list to sort; without it the sheet may have only one list. firstRow: what the person says row 1 is. */
  | { op: 'sort'; sheet: string; col: number; row?: number; dir: 'asc' | 'desc'; header?: boolean; firstRow?: 'headings' | 'data' }
  | { op: 'fill'; sheet: string; from: string; to: string }
  | { op: 'format'; sheet: string; range: string; format?: 'general' | 'number' | 'money' | 'percent' | 'date' | 'text'; currency?: string; bold?: boolean }
  | { op: 'width'; sheet: string; col: number; px: number }
  | { op: 'addSheet'; name: string }
  | { op: 'renameSheet'; sheet: string; name: string }
  | { op: 'deleteSheet'; sheet: string };

export interface FeatureBridgeRequests {
  /** Carry on after a restart. Resolves GodModeView. */
  'godMode.confirm': { id: string };
  /** Resolves the session's report, or null. */
  'godMode.report': { id: string };
  /** limit 1..50. Resolves { sessions }, newest first. */
  'godMode.history': { limit: number };
  /** The person's answer to a parked step. Resolves { answered }. */
  'godMode.answer': { entryId: string; answer: 'allow' | 'done' | 'skip' } | ({ entryId: string; answer: 'text'; text: string } & SecretOk);
  /** Opens a parked page in the bots' own browser; its address never comes here. Resolves { opened }. */
  'godMode.openPage': { entryId: string };
  /** Resolves { putBack, keptNewer }. */
  'godMode.restore': { sessionId: string; snapshotId: string };
  /** A Never rule: the step never runs, in God mode too. */
  'settings.addNeverRule': { botId: string | null; scope: { kind: 'tool' | 'host' | 'command'; tool: string; value: string } };

  /** The team a chat works with; null turns it off. Resolves the chat. */
  'thread.setTeam': { threadId: string; teamId: string | null };
  /** Which roles may not work, and the backup that may. Resolves { ok, problems }. */
  'team.check': { teamId: string; unattended: boolean } | { draft: TeamDraft; unattended: boolean } | { words: string };
  /** Resolves { live } (null: no team and no helpers). */
  'team.live': { threadId: string };
  /** Resolves { runId }. */
  'team.continue': { teamRunId: string };
  /** Keep one answer of a compare. Resolves the chat. */
  'team.keep': { teamRunId: string; roleId: string };

  /** Resolves { boards, removed }. */
  'board.list': Nothing;
  /** Resolves the board, or null. */
  'board.get': { boardId: string };
  /** These six resolve { ok, board } or { ok: false, problem }. */
  'board.create': { name: string };
  'board.rename': { boardId: string; name: string };
  'board.keep': {
    board: { id: string } | { name: string };
    threadId: string | null;
    tiles: { name: string; content: BoardContent; view: BoardView }[];
    /** Replaces that tile's content only, and takes one tile. */
    over?: string;
  };
  /** One call is one undo step, all or nothing. */
  'board.change': { boardId: string; changes: BoardChange[] };
  'board.undo': { boardId: string; tileId?: string; force?: true };
  'board.redo': { boardId: string };
  /** These two resolve { ok } or { ok: false, problem }. */
  'board.remove': { boardId: string };
  'board.restore': { boardId: string };
  /** Resolves { started, refused }. */
  'board.refresh': { tileIds: string[] };
  /** Main's own save dialog. Resolves { saved }. */
  'viz.save': { name: string; format: 'svg' | 'mermaid'; text: string };

  /** Resolves { book }. */
  'sheets.create': { threadId: string | null; name: string };
  /** Up to 200 rows and 60 columns. Resolves { rev, total, rows }. */
  'sheets.rows': { token: string; sheet: string; view: string | null; from: number; count: number; col: number; cols: number };
  /** Resolves { ok, book, touched } or a problem, as sheets.undo and sheets.resolve do. */
  'sheets.edit': { token: string; base: number; ops: SheetOp[] };
  /** The person's own last edit; botBatch takes back one change a bot made. */
  'sheets.undo': { token: string; redo?: true; botBatch?: string };
  /** Resolves { view, total }. */
  'sheets.view': { token: string; sheet: string; filters: { col: number; values?: string[]; text?: string; min?: number; max?: number }[] };
  /** Resolves { values, more }. */
  'sheets.values': { token: string; sheet: string; col: number; find?: string };
  /** Resolves { total, hit: { row, col, nth } | null }: the next cell of the sheet, or of its filtered list, that shows the words. */
  'sheets.find': { token: string; sheet: string; view: string | null; find: string; row: number; col: number; way: 'here' | 'next' | 'back' };
  /** Resolves { ok, book } or a problem. */
  'sheets.save': { token: string; as?: true };
  'sheets.resolve': { token: string; action: 'mine' | 'theirs' | 'discard' | 'original'; cells?: { sheet: string; at: string }[] };
  'sheets.close': { token: string };
  /** Any table in Majarra saved as a file. Resolves { ok, libraryId } or a problem. */
  'sheets.export': { name: string; columns: string[]; rows: CellIn[][]; as: 'xlsx' | 'csv' };

  /** Newest first, 50 at a time. Resolves { items, more }. */
  'library.list': { find?: string; kind?: string; botId?: string; before?: string };
  'library.act': { id: string; action: 'reveal' | 'trash' | 'forget' | 'keep' };
  /** These three resolve { roots }. */
  'folder.roots': { threadId: string | null };
  /** Main's own folder dialog. */
  'folder.add': Nothing;
  'folder.remove': { id: string };
  /** root: 'work', 'chat:<id>' or an added folder's id; path is relative to it. Resolves { ok, entries, more } or a problem. */
  'folder.list': { root: string; path: string };
  'folder.act': { root: string; path: string; action: 'reveal' | 'trash' } | { root: string; path: string; action: 'rename'; name: string };
  /** Resolves { url } or { problem }. */
  'documents.preview': { id: string; words: DocumentWordsView };

  /** These three, and thread.restore, resolve the chat. */
  'thread.rename': { threadId: string; title: string } | { threadId: string; words: string };
  'thread.pin': { threadId: string; on: boolean };
  'thread.archive': { threadId: string; on: boolean };
  'thread.restore': { threadId: string };
  /** What the confirm says. Resolves { running, helpers, copy, facts, routine }. */
  'thread.deleteInfo': { threadId: string };
  /** Resolves { threadIds, undoMs }. */
  'thread.delete': { threadId: string; forgetFacts: boolean };
  /** limit 1..50. Resolves { hits }. */
  'thread.search': { query: string; archived?: boolean; limit?: number };
  /** Main's own save dialog. Resolves { saved }. */
  'thread.export': { threadId: string; format: 'md' | 'pdf'; steps: boolean };
  /** How full the chat's context is. */
  'thread.context': { threadId: string };
  /** Resolves { status: started | nothing | busy | unavailable }. */
  'thread.compact': { threadId: string };
  /** Resolves { on, refused? }. */
  'plan.setMode': { threadId: string; on: boolean };
  /** Resolves { on, plan }. */
  'plan.get': { threadId: string };
  /** PLAN_CONFLICT when a newer plan is there. Resolves the plan. */
  'plan.save': { threadId: string; planId: string; text: string };
  /** Turns plan mode off and sends the plan. Resolves { message }. */
  'plan.approve': { threadId: string; planId: string; text: string } & SecretOk;
  'plan.dismiss': { threadId: string; planId: string };
  /** sideId null: a new side chat. Resolves { sideId } or { refused }. */
  'side.ask': { threadId: string; sideId: string | null; text: string } & SecretOk;
  'side.stop': { sideId: string };
  'side.close': { sideId: string };
  /** Resolves { queued }. */
  'thread.queue.edit': { threadId: string; id: string; text: string } & SecretOk;
  /** These three answer as attach.pick does. */
  'attach.text': { name: string; text: string } & SecretOk;
  'attach.chat': { threadId: string };
  'attach.file': { threadId: string; ref: string };
  /** Files under the chat's folder. Resolves { files }. */
  'attach.find': { threadId: string; query: string };
  /** These three resolve { prompts }. */
  'prompt.list': Nothing;
  'prompt.save': { id?: string; name: string; text: string };
  'prompt.remove': { id: string };

  /** Resolves { files, commands, pictures, research, makePictures }. */
  'engine.abilities': { threadId: string | null; botId: string | null };
  /** Resolves { tools }. */
  'toolInstall.list': Nothing;
  /** `line`: exactly the line the person saw. Resolves { ok } or a problem. */
  'toolInstall.start': { id: 'claude' | 'codex' | 'copilot' | 'cursor' | 'antigravity' | 'grok' | 'opencode' | 'devin'; action: 'install' | 'update'; line: string };
  /** Resolves { key }: whether one is kept, never the key. */
  'research.status': Nothing;
  /** Main reads the clipboard once and clears it. Resolves { ok } or a problem. */
  'research.pasteKey': Nothing;
  'research.removeKey': Nothing;
  /** Resolves { sources }. */
  'research.sources': { threadId: string };
  /** These two resolve { providers, chosen }. */
  'pictures.status': Nothing;
  'pictures.set': { provider: 'openai' | 'xai'; model: string } | { off: true };
  /** These two resolve { voice, rate }. */
  'settings.getReadAloud': Nothing;
  /** rate 0.5..2; voice null: the system's own. */
  'settings.setReadAloud': { voice: string | null; rate: number };
}
