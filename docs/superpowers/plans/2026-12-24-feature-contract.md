# Feature contract: packages 1 to 6

> **For agentic workers:** This is Stage 0 of six plans. One builder adds all of it in **one commit**. After that commit nobody edits a file listed under "Frozen" without a new contract commit. Where a plan and this file differ, this file wins.

**Goal:** Every channel, event, table and shared type of God mode, Orchestra, Boards, Sheets and library, Chat essentials and What models can do is in the repo, typed, and answers "not ready yet", so six packages can be built side by side.

**Checked while writing (2026-12-23):** every code block below was applied to a copy of `packages/shared`, `packages/core` and `apps/desktop/main` with stub handlers. `tsc` passes in all three, tests included in the type check. The six migrations ran up, down and up again, with a foreign key check after each, on a database made by the repo's own migrations 1 to 58 with teams, chats, runs and a goal in it (Node 24.24.0, SQLite 3.54.1). No vitest, renderer or Electron run was made.

**Plans:** `2026-12-24-{god-mode,orchestra,boards,sheets,chat-essentials,model-tools}.md`.

## Rules every package follows

1. **Not ready** is always `throw new NotImplementedError(channel)`, which the router turns into `NOT_IMPLEMENTED`. No new "not ready" code.
2. **An old channel never ignores a new field.** Until its task lands, its handler throws `NotImplementedError` when the field is there. The list is in section 6.
3. **Main judges** paths, commands, terms, schedules and secrets. The window sends ids, a token or a path relative to a named root, never a full path.
4. **One name for one thing.** `teamRunId` is a team's run, `runId` is a row of `run`. `libraryId` is a library item and is what a sheet tile holds. `ChatFamily` is the only walk over helper, role and handoff chats.
5. **A chat started for a job** has a row in `delegate_task`, `bot_handoff` or `model_team_role_run`. God mode, delete, spend and approvals all read those rows through `ChatFamily`.
6. **Schema numbers v59 to v64 are taken and frozen here.** All six land together, because `runMigrations` skips a version at or below the newest one applied. A later change takes v65 or higher. A task called "migration" in a plan now means the store on top of it and its tests.
7. `ENGINE_POLICY` rows, `allowUnattended` and `allowedModels` do not change in any package.
8. Copy: `en.json` only, which is flat with camel case keys. New keys start with `god`, `team`, `board`, `sheet`, `library`, `chat` or `model`, are added when they are used (a test refuses unused keys), and stand together: the mount commit gives each package one run of lines that starts with its screen's title, and a package adds keys only inside its own run.

## 1. Channel names

`packages/shared/src/channels.ts`: after `'machine.setForThread'`, in this order (80 new, 367 in all). The same order goes in `BRIDGE_CHANNELS` (`renderer/src/bridge.ts`) and `EXPECTED_CHANNELS` (`e2e/bridge-contract.ts`).

```ts
  // God mode (2026-12-24)
  'godMode.confirm',
  'godMode.report',
  'godMode.history',
  'godMode.answer',
  'godMode.openPage',
  'godMode.restore',
  'settings.addNeverRule',
  // Orchestra
  'thread.setTeam',
  'team.check',
  'team.live',
  'team.continue',
  'team.keep',
  // Boards
  'board.list',
  'board.get',
  'board.create',
  'board.rename',
  'board.remove',
  'board.restore',
  'board.keep',
  'board.change',
  'board.undo',
  'board.redo',
  'board.refresh',
  'viz.save',
  // Sheets
  'sheets.create',
  'sheets.rows',
  'sheets.edit',
  'sheets.undo',
  'sheets.view',
  'sheets.values',
  'sheets.find',
  'sheets.save',
  'sheets.resolve',
  'sheets.close',
  'sheets.export',
  // Library and folders
  'library.list',
  'library.act',
  'folder.roots',
  'folder.add',
  'folder.remove',
  'folder.list',
  'folder.act',
  'documents.preview',
  // Chat essentials
  'thread.rename',
  'thread.pin',
  'thread.archive',
  'thread.deleteInfo',
  'thread.delete',
  'thread.restore',
  'thread.search',
  'thread.export',
  'thread.context',
  'thread.compact',
  'plan.setMode',
  'plan.get',
  'plan.save',
  'plan.approve',
  'plan.dismiss',
  'side.ask',
  'side.stop',
  'side.close',
  'thread.queue.edit',
  'attach.text',
  'attach.chat',
  'attach.find',
  'attach.file',
  'prompt.list',
  'prompt.save',
  'prompt.remove',
  // What models can do
  'engine.abilities',
  'toolInstall.list',
  'toolInstall.start',
  'research.status',
  'research.pasteKey',
  'research.removeKey',
  'research.sources',
  'pictures.status',
  'pictures.set',
  'settings.getReadAloud',
  'settings.setReadAloud',
```

Six pushes, after `UPDATES_CHANGED_CHANNEL` in `IPC_PUSH_CHANNEL_NAMES` (15 in all):

| Const | Name | Preload | Sender in `run-events.ts` | Payload schema, reader | Sent by |
|---|---|---|---|---|---|
| `BOARD_CHANGED_CHANNEL` | `board.changed` | `onBoardChanged` | `createBoardChangedSender` | `boardChangedPayloadSchema`, `parseBoardChangedPayload` | every board change |
| `FILES_CHANGED_CHANNEL` | `files.changed` | `onFilesChanged` | `createFilesChangedSender` | `filesChangedPayloadSchema`, `parseFilesChangedPayload` | a book or the library changed |
| `TEAM_UPDATED_CHANNEL` | `team.updated` | `onTeamUpdated` | `createTeamUpdatedSender` | `teamLiveSchema`, `parseTeamUpdatedPayload` | at most 4 a second for one chat |
| `THREAD_CHANGED_CHANNEL` | `thread.changed` | `onThreadChanged` | `createThreadChangedSender` | `threadChangedPayloadSchema`, `parseThreadChangedPayload` | list, plan or context changed |
| `SIDE_EVENT_CHANNEL` | `side.event` | `onSideEvent` | `createSideEventSender` | `sideEventPayloadSchema`, `parseSideEventPayload` | a side question's answer |
| `TOOL_OUTPUT_CHANNEL` | `run.toolOutput` | `onToolOutput` | `createToolOutputSender` | `toolOutputPayloadSchema`, `parseToolOutputPayload` | a running command, masked, not stored |

Each sender has the shape of `createUpdatesChangedSender`. `MAX_CLIPBOARD_TEXT` becomes `1_000_000` here and in `bridge.ts`.

## 2. New shared files

Copy as they are. `packages/shared/src/index.ts` gains `export * from './<name>.js';` for these seven.

### `packages/shared/src/paste.ts`: secrets in pasted words

```ts file=packages/shared/src/paste.ts
import { z } from 'zod';

/** What a pasted secret looks like. Only the kind crosses to the window, never the text. */
export const PASTED_SECRET_KINDS = ['api_key', 'access_token', 'private_key', 'connection_string'] as const;
export type PastedSecretKind = (typeof PASTED_SECRET_KINDS)[number];
/** The error code of every request that carries the person's own words and holds a secret. */
export const SECRET_IN_TEXT = 'SECRET_IN_TEXT';
/** On those requests: the person read the notice and wants the words sent as they are. */
export const secretOk = z.literal(true).optional();
```

### `packages/shared/src/team-live.ts`: Orchestra

```ts file=packages/shared/src/team-live.ts
import { z } from 'zod';
import { TEAM_ROLES_MAX, TEAM_RUN_STATUSES, TEAM_STYLES, teamDraftSchema, teamRoleId, teamRoleKind } from './model-team.js';
import type { ThreadSummary } from './thread.js';

export const TEAM_ROLE_PROBLEMS = ['ENGINE_MODEL_NOT_ALLOWED', 'ENGINE_NOT_UNATTENDED', 'ENGINE_TERMS_NOT_CHECKED', 'ENGINE_MODEL_NOT_SELECTABLE'] as const;
export const teamRoleProblemSchema = z.strictObject({
  roleId: teamRoleId,
  code: z.enum(TEAM_ROLE_PROBLEMS),
  /** The index of the first backup that may take the role; null when none may. */
  backup: z.number().int().min(0).max(1).nullable(),
});
export type TeamRoleProblem = z.output<typeof teamRoleProblemSchema>;

export const TEAM_LIVE_STATES = ['waiting', 'working', 'needs_you', 'asking', 'done', 'sent_back', 'stopped', 'limit', 'failed'] as const;
export type TeamLiveState = (typeof TEAM_LIVE_STATES)[number];
const used = z.strictObject({ engine: z.string().max(64), model: z.string().max(100).nullable() });
export const teamLiveRoleSchema = z.strictObject({
  roleId: teamRoleId,
  label: z.string().max(60),
  kind: teamRoleKind,
  stage: z.number().int().min(0).max(TEAM_ROLES_MAX - 1).nullable(),
  threadId: z.uuid().nullable(),
  /** What it runs on now, and what the person chose. They differ after a backup took over. */
  used,
  planned: used,
  state: z.enum(TEAM_LIVE_STATES),
  startedAt: z.iso.datetime().nullable(),
  seconds: z.number().min(0),
});
export const teamLiveHelperSchema = z.strictObject({
  threadId: z.uuid(),
  /** The role whose chat started it; null for a helper of the chat itself. */
  roleId: teamRoleId.nullable(),
  title: z.string().max(80),
  state: z.enum(TEAM_LIVE_STATES),
  used,
});
export const teamLiveSchema = z.strictObject({
  /** The team run; null when the chat has helpers and no team. */
  teamRunId: z.uuid().nullable(),
  threadId: z.uuid(),
  teamId: z.uuid().nullable(),
  teamName: z.string().max(60),
  style: z.enum(TEAM_STYLES),
  status: z.enum(TEAM_RUN_STATUSES),
  roles: z.array(teamLiveRoleSchema).max(TEAM_ROLES_MAX),
  helpers: z.array(teamLiveHelperSchema).max(50),
  sentBack: z.number().int().min(0),
  asks: z.strictObject({ used: z.number().int().min(0), max: z.number().int().min(0) }),
});
export type TeamLive = z.output<typeof teamLiveSchema>;

export const orchestraRequestSchemas = {
  // The team a chat works with; null turns it off.
  'thread.setTeam': z.strictObject({ threadId: z.uuid(), teamId: z.uuid().nullable() }),
  'team.check': z.union([
    z.strictObject({ teamId: z.uuid(), unattended: z.boolean() }),
    z.strictObject({ draft: teamDraftSchema, unattended: z.boolean() }),
  ]),
  'team.live': z.strictObject({ threadId: z.uuid() }),
  'team.continue': z.strictObject({ teamRunId: z.uuid() }),
  'team.keep': z.strictObject({ teamRunId: z.uuid(), roleId: teamRoleId }),
} as const;

export interface OrchestraResponses {
  'thread.setTeam': ThreadSummary;
  'team.check': { ok: boolean; problems: TeamRoleProblem[] };
  'team.live': { live: TeamLive | null };
  /** The new run on the team's chat. */
  'team.continue': { runId: string };
  'team.keep': ThreadSummary;
}
export type OrchestraChannel = keyof typeof orchestraRequestSchemas;

/** Why a reply was not simply the chat's own model: shown as a small mark on the reply. */
export const REPLY_WHY_CODES = ['backup', 'plan_full', 'short_message', 'room_match', 'team'] as const;
export const replyWhySchema = z.strictObject({ code: z.enum(REPLY_WHY_CODES), detail: z.string().max(300) });
export type ReplyWhy = z.output<typeof replyWhySchema>;

export type TeamUpdatedParseResult = { ok: true; payload: TeamLive } | { ok: false; issues: { path: string; code: string }[] };
export function parseTeamUpdatedPayload(payload: unknown): TeamUpdatedParseResult {
  const r = teamLiveSchema.safeParse(payload);
  return r.success ? { ok: true, payload: r.data } : { ok: false, issues: r.error.issues.map((i) => ({ path: i.path.join('.'), code: i.code })) };
}
```

### `packages/shared/src/board.ts`: Boards

```ts file=packages/shared/src/board.ts
import { z } from 'zod';

export const BOARDS_MAX = 100;
export const BOARD_TILES_MAX = 40;
export const BOARD_NAME_MAX = 80;
export const BOARD_ROWS_MAX = 2000;
export const BOARD_COLUMNS_MAX = 30;
export const DIAGRAM_NODES_MAX = 200;
export const DIAGRAM_LINKS_MAX = 400;
/** One tile's content as JSON; the MCP bridge takes 1 MB a call. */
export const BOARD_CONTENT_BYTES_MAX = 400_000;
/** One board. The grid has 12 columns and 40px rows. */
export const BOARD_BYTES_MAX = 4_000_000;
export const BOARD_CHART_TYPES = ['table', 'line', 'bar', 'area', 'pie', 'scatter'] as const;

const id = z.uuid();
const rev = z.number().int().min(0);
/** No control characters and no marks that turn text round, as for bot names. */
// eslint-disable-next-line no-control-regex
const ONE_LINE = /^[^\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]*$/;
export const boardNameSchema = z.string().trim().min(1).max(BOARD_NAME_MAX).regex(ONE_LINE);
const column = z.string().trim().min(1).max(100);
const cell = z.union([z.string().max(500), z.number().finite(), z.null()]);
const unique = (list: readonly string[]): boolean => new Set(list).size === list.length;

export const boardDataSchema = z
  .strictObject({ kind: z.literal('data'), columns: z.array(column).min(1).max(BOARD_COLUMNS_MAX).refine(unique, { message: 'Two columns share a name' }), rows: z.array(z.array(cell).max(BOARD_COLUMNS_MAX)).max(BOARD_ROWS_MAX) })
  .refine((d) => d.rows.every((r) => r.length === d.columns.length), { message: 'A row is not as wide as the columns', path: ['rows'] });
export const boardNumbersSchema = z.strictObject({
  kind: z.literal('numbers'),
  items: z.array(z.strictObject({ label: z.string().min(1).max(100), value: z.string().min(1).max(60), change: z.string().max(60).optional() })).min(1).max(12),
});
const nodeId = z.string().regex(/^[A-Za-z0-9_-]{1,40}$/);
export const diagramNodeSchema = z.strictObject({ id: nodeId, label: z.string().max(120), shape: z.enum(['box', 'round', 'decision', 'circle', 'store']).default('box'), group: z.string().min(1).max(60).optional() });
export const diagramLinkSchema = z.strictObject({ from: nodeId, to: nodeId, label: z.string().min(1).max(80).optional(), line: z.enum(['solid', 'dashed', 'thick']).default('solid'), arrow: z.enum(['end', 'both', 'none']).default('end') });
export const boardDiagramSchema = z
  .strictObject({ kind: z.literal('diagram'), direction: z.enum(['down', 'right']).default('down'), nodes: z.array(diagramNodeSchema).max(DIAGRAM_NODES_MAX), links: z.array(diagramLinkSchema).max(DIAGRAM_LINKS_MAX) })
  .refine((d) => unique(d.nodes.map((n) => n.id)), { message: 'Two boxes share an id', path: ['nodes'] })
  .refine((d) => { const has = new Set(d.nodes.map((n) => n.id)); return d.links.every((l) => has.has(l.from) && has.has(l.to)); }, { message: 'A link names a box that is not there', path: ['links'] });
export const boardNoteSchema = z.strictObject({ kind: z.literal('note'), text: z.string().max(8000) });
export const boardPageSchema = z.strictObject({ kind: z.literal('page'), html: z.string().min(1).max(300_000) });
/** A live look at a sheet in the library: its library item, never a path. */
export const boardSheetSchema = z.strictObject({ kind: z.literal('sheet'), libraryId: id, sheet: z.string().min(1).max(31).optional(), range: z.string().regex(/^[A-Z]{1,3}\d{1,7}:[A-Z]{1,3}\d{1,7}$/).optional() });
export const boardContentSchema = z.discriminatedUnion('kind', [boardDataSchema, boardNumbersSchema, boardDiagramSchema, boardNoteSchema, boardPageSchema, boardSheetSchema]);
export type BoardContent = z.output<typeof boardContentSchema>;

export const dataViewSchema = z.strictObject({
  as: z.enum(BOARD_CHART_TYPES),
  x: column.nullable(),
  y: z.array(column).max(12),
  stacked: z.boolean(),
  filters: z.array(z.strictObject({ column, op: z.enum(['is', 'is_not', 'contains', 'over', 'under']), value: z.string().max(200) })).max(10),
  sort: z.strictObject({ column, direction: z.enum(['asc', 'desc']) }).nullable(),
});
const at = z.number().int().min(-20_000).max(20_000);
export const diagramViewSchema = z.strictObject({ at: z.record(nodeId, z.strictObject({ x: at, y: at })).refine((r) => Object.keys(r).length <= DIAGRAM_NODES_MAX, { message: 'Too many boxes' }) });
export const boardViewSchema = z.union([dataViewSchema, diagramViewSchema, z.strictObject({})]);
export type BoardView = z.output<typeof boardViewSchema>;
export const boardPlaceSchema = z.strictObject({ x: z.number().int().min(0).max(11), y: z.number().int().min(0).max(2000), w: z.number().int().min(3).max(12), h: z.number().int().min(3).max(30) }).refine((p) => p.x + p.w <= 12, { message: 'Past the right edge' });
export type BoardPlace = z.output<typeof boardPlaceSchema>;

export const boardTileSchema = z.strictObject({
  id, name: boardNameSchema, content: boardContentSchema, view: boardViewSchema, place: boardPlaceSchema, contentRev: rev,
  changedBy: z.enum(['person', 'bot']), botId: id.nullable(), threadId: id.nullable(), routineId: id.nullable(),
  contentAt: z.iso.datetime(), canRefresh: z.boolean(), canPutBack: z.boolean(),
});
export type BoardTile = z.output<typeof boardTileSchema>;
/** undo and redo hold the step's words, such as "Move Revenue"; null: nothing to undo. */
export const boardSchema = z.strictObject({ id, name: boardNameSchema, rev, tiles: z.array(boardTileSchema).max(BOARD_TILES_MAX), undo: z.string().max(200).nullable(), redo: z.string().max(200).nullable() });
export type Board = z.output<typeof boardSchema>;

export const boardChangeSchema = z.discriminatedUnion('op', [
  z.strictObject({ op: z.literal('place'), tileId: id, place: boardPlaceSchema }),
  z.strictObject({ op: z.literal('view'), tileId: id, view: boardViewSchema }),
  z.strictObject({ op: z.literal('name'), tileId: id, name: boardNameSchema }),
  z.strictObject({ op: z.literal('remove'), tileId: id }),
  z.strictObject({ op: z.literal('routine'), tileId: id, routineId: id.nullable() }),
  z.strictObject({ op: z.literal('content'), tileId: id, contentRev: rev, content: z.discriminatedUnion('kind', [boardDiagramSchema, boardNoteSchema]) }),
  z.strictObject({ op: z.literal('add'), name: boardNameSchema, content: boardContentSchema, view: boardViewSchema.optional(), place: boardPlaceSchema.optional() }),
]);
export type BoardChange = z.output<typeof boardChangeSchema>;
export const BOARD_PROBLEMS = ['gone', 'name_taken', 'full', 'too_large', 'changed', 'nothing', 'no_tools', 'no_chat'] as const;
export type BoardProblem = (typeof BOARD_PROBLEMS)[number];

export const boardRequestSchemas = {
  'board.list': z.strictObject({}),
  'board.get': z.strictObject({ boardId: id }),
  'board.create': z.strictObject({ name: boardNameSchema }),
  'board.rename': z.strictObject({ boardId: id, name: boardNameSchema }),
  'board.remove': z.strictObject({ boardId: id }),
  'board.restore': z.strictObject({ boardId: id }),
  // The person's Keep. `over` replaces that tile's content only and takes exactly one tile.
  'board.keep': z
    .strictObject({
      board: z.union([z.strictObject({ id }), z.strictObject({ name: boardNameSchema })]),
      threadId: id.nullable(),
      tiles: z.array(z.strictObject({ name: boardNameSchema, content: boardContentSchema, view: boardViewSchema })).min(1).max(12),
      over: id.optional(),
    })
    .refine((k) => k.over === undefined || k.tiles.length === 1, { message: 'One tile replaces one tile', path: ['over'] }),
  // One call is one undo step, all or nothing.
  'board.change': z.strictObject({ boardId: id, changes: z.array(boardChangeSchema).min(1).max(40) }),
  'board.undo': z.strictObject({ boardId: id, tileId: id.optional(), force: z.literal(true).optional() }),
  'board.redo': z.strictObject({ boardId: id }),
  'board.refresh': z.strictObject({ tileIds: z.array(id).min(1).max(BOARD_TILES_MAX) }),
  // Pictures and diagram text only. Tables are saved by sheets.export.
  'viz.save': z.strictObject({ name: z.string().trim().min(1).max(100), format: z.enum(['svg', 'mermaid']), text: z.string().min(1).max(2_000_000) }),
} as const;

const problem = z.strictObject({ ok: z.literal(false), problem: z.enum(BOARD_PROBLEMS) });
export const boardResultSchema = z.union([z.strictObject({ ok: z.literal(true), board: boardSchema, tileIds: z.array(id).max(12).optional() }), problem]);
export type BoardResult = z.output<typeof boardResultSchema>;
const doneSchema = z.union([z.strictObject({ ok: z.literal(true) }), problem]);
export const boardListedSchema = z.strictObject({ id, name: boardNameSchema, tiles: z.number().int().min(0), updatedAt: z.iso.datetime(), changedBy: z.enum(['person', 'bot']), threadIds: z.array(id).max(20) });
export const boardResponseSchemas = {
  'board.list': z.strictObject({ boards: z.array(boardListedSchema).max(BOARDS_MAX), removed: z.array(z.strictObject({ id, name: boardNameSchema })).max(BOARDS_MAX) }),
  'board.get': boardSchema.nullable(),
  'board.create': boardResultSchema,
  'board.rename': boardResultSchema,
  'board.remove': doneSchema,
  'board.restore': doneSchema,
  'board.keep': boardResultSchema,
  'board.change': boardResultSchema,
  'board.undo': boardResultSchema,
  'board.redo': boardResultSchema,
  'board.refresh': z.strictObject({ started: z.array(z.strictObject({ tileId: id, threadId: id })), refused: z.array(z.strictObject({ tileId: id, problem: z.enum(BOARD_PROBLEMS) })) }),
  'viz.save': z.strictObject({ saved: z.boolean() }),
} as const;
export type BoardChannel = keyof typeof boardRequestSchemas;
export type BoardResponses = { [K in BoardChannel]: z.output<(typeof boardResponseSchemas)[K]> };

export const boardChangedPayloadSchema = z.strictObject({ boardId: id, rev, by: z.enum(['person', 'bot']), threadId: id.nullable(), tileId: id.nullable() });
export type BoardChangedPayload = z.output<typeof boardChangedPayloadSchema>;
export function parseBoardChangedPayload(payload: unknown): { ok: true; payload: BoardChangedPayload } | { ok: false; issues: { path: string; code: string }[] } {
  const r = boardChangedPayloadSchema.safeParse(payload);
  return r.success ? { ok: true, payload: r.data } : { ok: false, issues: r.error.issues.map((i) => ({ path: i.path.join('.'), code: i.code })) };
}
```

### `packages/shared/src/sheets.ts`: Sheets

```ts file=packages/shared/src/sheets.ts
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
  z.strictObject({ op: z.literal('sort'), sheet, col, dir: z.enum(['asc', 'desc']), header: z.boolean() }),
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
/** t: as shown. k: number, text, boolean or error. f: its formula. v: what to edit when that is not t. m: a mark. */
export const sheetCellSchema = z.strictObject({
  t: z.string().max(1000), k: z.enum(['n', 's', 'b', 'e']), f: z.string().max(8192).optional(), v: z.string().max(32_767).optional(),
  m: z.enum(['kept', 'stale', 'bot', 'clash']).optional(), b: z.literal(true).optional(),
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
const edited = z.union([z.strictObject({ ok: z.literal(true), book: sheetBookSchema, touched: n }), bad]);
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
```

### `packages/shared/src/library.ts`: Library and folders

```ts file=packages/shared/src/library.ts
import { z } from 'zod';
import { DOCUMENT_KEEP_PROBLEMS, documentWordsSchema } from './documents.js';

/** document, deck, pdf, sheet, image, page, text, data, board, link. No list: a later package may add one. */
export const libraryKind = z.string().regex(/^[a-z]{2,20}$/);
export const LIBRARY_SOURCES = ['file', 'board', 'link'] as const;
export const libraryItemSchema = z.strictObject({
  id: z.uuid(), kind: libraryKind, title: z.string().max(200), name: z.string().max(300), source: z.enum(LIBRARY_SOURCES),
  /** source 'board' only: the board to open. */
  boardId: z.uuid().optional(),
  botId: z.uuid().nullable(), threadId: z.uuid().nullable(), bytes: z.number().int().min(0).nullable(), at: z.iso.datetime(),
  kept: z.boolean(),
  /** The file is no longer where it was made. */
  missing: z.boolean(),
  /** A document whose words can still be read and edited here. */
  words: z.boolean(),
});
export type LibraryItem = z.output<typeof libraryItemSchema>;

/** 'work': the bots' workspace. 'chat:<id>': that chat's own folder. A uuid: a folder the person added. */
export const folderRootId = z.union([z.literal('work'), z.string().regex(/^chat:[0-9a-f-]{36}$/), z.uuid()]);
/** Relative to its root, with forward slashes; '' is the root itself. Main judges it. */
export const folderPath = z.string().max(1024);
export const folderRootSchema = z.strictObject({ id: folderRootId, name: z.string().max(255), removable: z.boolean() });
export const folderEntrySchema = z.strictObject({ name: z.string().max(255), folder: z.boolean(), bytes: z.number().int().min(0).nullable(), at: z.iso.datetime().nullable(), opens: z.boolean() });
export const FOLDER_PROBLEMS = ['gone', 'outside', 'taken', 'bad_name', 'in_use', 'unreadable'] as const;

export const libraryRequestSchemas = {
  'library.list': z.strictObject({ find: z.string().max(200).optional(), kind: libraryKind.optional(), botId: z.uuid().optional(), before: z.iso.datetime().optional() }),
  'library.act': z.strictObject({ id: z.uuid(), action: z.enum(['reveal', 'trash', 'forget', 'keep']) }),
  'folder.roots': z.strictObject({ threadId: z.uuid().nullable() }),
  // Main's own folder dialog.
  'folder.add': z.strictObject({}),
  'folder.remove': z.strictObject({ id: z.uuid() }),
  'folder.list': z.strictObject({ root: folderRootId, path: folderPath }),
  'folder.act': z.union([
    z.strictObject({ root: folderRootId, path: folderPath.min(1), action: z.enum(['reveal', 'trash']) }),
    z.strictObject({ root: folderRootId, path: folderPath.min(1), action: z.literal('rename'), name: z.string().trim().min(1).max(255) }),
  ]),
  'documents.preview': z.strictObject({ id: z.uuid(), words: documentWordsSchema }),
} as const;
const roots = z.strictObject({ roots: z.array(folderRootSchema).max(100) });
export const libraryResponseSchemas = {
  'library.list': z.strictObject({ items: z.array(libraryItemSchema).max(50), more: z.boolean() }),
  'library.act': z.strictObject({ done: z.literal(true) }),
  'folder.roots': roots,
  'folder.add': roots,
  'folder.remove': roots,
  'folder.list': z.union([z.strictObject({ ok: z.literal(true), entries: z.array(folderEntrySchema).max(1000), more: z.boolean() }), z.strictObject({ ok: z.literal(false), problem: z.enum(FOLDER_PROBLEMS) })]),
  'folder.act': z.union([z.strictObject({ ok: z.literal(true) }), z.strictObject({ ok: z.literal(false), problem: z.enum(FOLDER_PROBLEMS) })]),
  'documents.preview': z.union([z.strictObject({ url: z.string().regex(/^app:\/\/majarra\/frames\/[0-9a-f-]{36}\.pdf$/) }), z.strictObject({ problem: z.enum(DOCUMENT_KEEP_PROBLEMS) })]),
} as const;
export type LibraryChannel = keyof typeof libraryRequestSchemas;
export type LibraryResponses = { [K in LibraryChannel]: z.output<(typeof libraryResponseSchemas)[K]> };
```

### `packages/shared/src/chat-essentials.ts`: Chat essentials

```ts file=packages/shared/src/chat-essentials.ts
import { z } from 'zod';
import { attachmentResponseSchemas } from './attachments.js';
import { secretOk } from './paste.js';
import { queueResponseSchemas, QUEUE_TEXT_MAX } from './queue.js';
import type { ThreadMessage, ThreadSummary } from './thread.js';

export const CHAT_TITLE_MAX = 200;
/** 32,000 characters fit in a message; "Do this plan:" goes before the plan. */
export const PLAN_TEXT_MAX = 31_000;
export const SIDE_TEXT_MAX = 8_000;
export const CHAT_UNDO_MS = 30_000;
export const SAVED_PROMPTS_MAX = 100;
export const PASTE_TEXT_MAX = 1_000_000;

const threadId = z.uuid();
const id = z.uuid();
const said = (max: number) => z.string().max(max).refine((t) => t.trim().length > 0, { message: 'Message is empty' });

export const chatHitSchema = z.strictObject({
  threadId, title: z.string().max(CHAT_TITLE_MAX), messageId: id.nullable(), role: z.enum(['user', 'assistant']).nullable(),
  snippet: z.string().max(400), at: z.iso.datetime(), archived: z.boolean(),
});
export type ChatHit = z.output<typeof chatHitSchema>;
export const contextViewSchema = z.strictObject({
  engine: z.string().max(64).nullable(), usedTokens: z.number().int().min(0).nullable(), windowTokens: z.number().int().min(1).nullable(),
  compactedAt: z.iso.datetime().nullable(),
  /** How many messages the running summary covers. */
  summed: z.number().int().min(0), compacting: z.boolean(),
});
export type ContextView = z.output<typeof contextViewSchema>;
export const PLAN_STATUSES = ['draft', 'approved', 'dismissed'] as const;
export const planViewSchema = z.strictObject({ id, text: z.string().max(PLAN_TEXT_MAX), status: z.enum(PLAN_STATUSES), createdAt: z.iso.datetime() });
export type PlanView = z.output<typeof planViewSchema>;
export const savedPromptSchema = z.strictObject({ id, name: z.string().trim().min(1).max(60), text: said(QUEUE_TEXT_MAX) });
export type SavedPrompt = z.output<typeof savedPromptSchema>;

export const chatEssentialsRequestSchemas = {
  'thread.rename': z.strictObject({ threadId, title: z.string().trim().min(1).max(CHAT_TITLE_MAX) }),
  'thread.pin': z.strictObject({ threadId, on: z.boolean() }),
  'thread.archive': z.strictObject({ threadId, on: z.boolean() }),
  'thread.deleteInfo': z.strictObject({ threadId }),
  'thread.delete': z.strictObject({ threadId, forgetFacts: z.boolean() }),
  'thread.restore': z.strictObject({ threadId }),
  'thread.search': z.strictObject({ query: z.string().trim().min(1).max(200), archived: z.boolean().optional(), limit: z.int().min(1).max(50).optional() }),
  'thread.export': z.strictObject({ threadId, format: z.enum(['md', 'pdf']), steps: z.boolean() }),
  'thread.context': z.strictObject({ threadId }),
  'thread.compact': z.strictObject({ threadId }),
  'plan.setMode': z.strictObject({ threadId, on: z.boolean() }),
  'plan.get': z.strictObject({ threadId }),
  'plan.save': z.strictObject({ threadId, planId: id, text: said(PLAN_TEXT_MAX) }),
  'plan.approve': z.strictObject({ threadId, planId: id, text: said(PLAN_TEXT_MAX), secretOk }),
  'plan.dismiss': z.strictObject({ threadId, planId: id }),
  'side.ask': z.strictObject({ threadId, sideId: id.nullable(), text: said(SIDE_TEXT_MAX), secretOk }),
  'side.stop': z.strictObject({ sideId: id }),
  'side.close': z.strictObject({ sideId: id }),
  'thread.queue.edit': z.strictObject({ threadId, id: z.string().min(1).max(100), text: said(QUEUE_TEXT_MAX), secretOk }),
  'attach.text': z.strictObject({ name: z.string().trim().min(1).max(255), text: z.string().min(1).max(PASTE_TEXT_MAX) }),
  'attach.chat': z.strictObject({ threadId }),
  'attach.find': z.strictObject({ threadId, query: z.string().max(200) }),
  'attach.file': z.strictObject({ threadId, ref: id }),
  'prompt.list': z.strictObject({}),
  'prompt.save': z.strictObject({ id: id.optional(), name: savedPromptSchema.shape.name, text: savedPromptSchema.shape.text }),
  'prompt.remove': z.strictObject({ id }),
} as const;

type Picked = z.output<(typeof attachmentResponseSchemas)['attach.pick']>;
type Prompts = { prompts: SavedPrompt[] };
export interface ChatEssentialsResponses {
  'thread.rename': ThreadSummary;
  'thread.pin': ThreadSummary;
  'thread.archive': ThreadSummary;
  /** What the confirm says: is it working, chats that go with it, its git copy, facts learned in it, the routine that writes in it. */
  'thread.deleteInfo': { running: boolean; helpers: number; copy: { unsaved: boolean } | null; facts: number; routine: string | null };
  'thread.delete': { threadIds: string[]; undoMs: number };
  'thread.restore': ThreadSummary;
  'thread.search': { hits: ChatHit[] };
  'thread.export': { saved: boolean };
  'thread.context': ContextView;
  'thread.compact': { status: 'started' | 'nothing' | 'busy' | 'unavailable' };
  'plan.setMode': { on: boolean; refused?: 'ENGINE' | 'ROOM' | 'GOAL' };
  'plan.get': { on: boolean; plan: PlanView | null };
  'plan.save': PlanView;
  'plan.approve': { message: ThreadMessage };
  'plan.dismiss': { on: false };
  'side.ask': { sideId: string } | { refused: 'ENGINE' | 'CAP' | 'ROOM' | 'TWO_OPEN' };
  'side.stop': { ok: true };
  'side.close': { ok: true };
  'thread.queue.edit': z.output<(typeof queueResponseSchemas)['thread.queue.list']>;
  'attach.text': Picked;
  'attach.chat': Picked;
  'attach.find': { files: { ref: string; name: string }[] };
  'attach.file': Picked;
  'prompt.list': Prompts;
  'prompt.save': Prompts;
  'prompt.remove': Prompts;
}
export type ChatEssentialsChannel = keyof typeof chatEssentialsRequestSchemas;

/** CHAT_NOT_ALLOWED: a room's, a role's or a helper's chat. PLAN_CONFLICT: a newer plan is there. */
export const CHAT_ERROR_CODES = Object.freeze(['CHAT_NOT_ALLOWED', 'ENGINE_NOT_CONNECTED', 'PLAN_CONFLICT', 'PLAN_MODE_ON'] as const);
export type ChatErrorCode = (typeof CHAT_ERROR_CODES)[number];

export const threadChangedPayloadSchema = z.strictObject({ threadId, what: z.enum(['list', 'plan', 'context']) });
export type ThreadChangedPayload = z.output<typeof threadChangedPayloadSchema>;
export const sideEventPayloadSchema = z.discriminatedUnion('type', [
  z.strictObject({ sideId: id, threadId, seq: z.int().min(0), type: z.literal('delta'), text: z.string().min(1).max(64_000) }),
  z.strictObject({ sideId: id, threadId, seq: z.int().min(0), type: z.literal('done') }),
  z.strictObject({ sideId: id, threadId, seq: z.int().min(0), type: z.literal('error'), code: z.string().max(64) }),
]);
export type SideEventPayload = z.output<typeof sideEventPayloadSchema>;
/** toolCallId as in the run's tool_call event. Never stored. */
export const toolOutputPayloadSchema = z.strictObject({ threadId, runId: z.string().min(1).max(128), toolCallId: z.string().min(1).max(200), chunk: z.string().min(1).max(4000) });
export type ToolOutputPayload = z.output<typeof toolOutputPayloadSchema>;
type Parsed<T> = { ok: true; payload: T } | { ok: false; issues: { path: string; code: string }[] };
const read = <T>(schema: z.ZodType<T>, payload: unknown): Parsed<T> => {
  const r = schema.safeParse(payload);
  return r.success ? { ok: true, payload: r.data } : { ok: false, issues: r.error.issues.map((i) => ({ path: i.path.join('.'), code: String(i.code) })) };
};
export const parseThreadChangedPayload = (p: unknown): Parsed<ThreadChangedPayload> => read(threadChangedPayloadSchema, p);
export const parseSideEventPayload = (p: unknown): Parsed<SideEventPayload> => read(sideEventPayloadSchema, p);
export const parseToolOutputPayload = (p: unknown): Parsed<ToolOutputPayload> => read(toolOutputPayloadSchema, p);
```

### `packages/shared/src/model-tools.ts`: What models can do

```ts file=packages/shared/src/model-tools.ts
import { z } from 'zod';

export const INSTALL_TOOL_IDS = ['claude', 'codex', 'copilot', 'cursor', 'antigravity', 'grok', 'opencode', 'devin'] as const;
export type InstallToolId = (typeof INSTALL_TOOL_IDS)[number];
export const INSTALL_PROBLEMS = ['changed', 'not_offered', 'running', 'needs_missing', 'no_terminal', 'failed'] as const;
export const RESEARCH_SOURCES_MAX = 200;
export const PICTURE_PROVIDERS = ['openai', 'xai'] as const;

const line = z.string().min(1).max(500);
const needs = z.enum(['node', 'winget']).nullable();
const pictureModel = z.string().min(1).max(100);
export const readAloudSchema = z.strictObject({ voice: z.string().min(1).max(200).nullable(), rate: z.number().min(0.5).max(2) });
const picturesStatus = z.strictObject({
  providers: z.array(z.strictObject({ id: z.enum(PICTURE_PROVIDERS), connected: z.boolean(), models: z.array(pictureModel).max(20) })).max(2),
  chosen: z.strictObject({ provider: z.enum(PICTURE_PROVIDERS), model: pictureModel }).nullable(),
});

export const modelToolsRequestSchemas = {
  'engine.abilities': z.strictObject({ threadId: z.uuid().nullable(), botId: z.uuid().nullable() }),
  'toolInstall.list': z.strictObject({}),
  // The line the person saw; main starts it only when it equals the line in main's own table.
  'toolInstall.start': z.strictObject({ id: z.enum(INSTALL_TOOL_IDS), action: z.enum(['install', 'update']), line }),
  'research.status': z.strictObject({}),
  // Main reads the clipboard, keeps the key in the vault and clears the clipboard.
  'research.pasteKey': z.strictObject({}),
  'research.removeKey': z.strictObject({}),
  'research.sources': z.strictObject({ threadId: z.uuid() }),
  'pictures.status': z.strictObject({}),
  'pictures.set': z.union([z.strictObject({ provider: z.enum(PICTURE_PROVIDERS), model: pictureModel }), z.strictObject({ off: z.literal(true) })]),
  'settings.getReadAloud': z.strictObject({}),
  'settings.setReadAloud': readAloudSchema,
} as const;
export const modelToolsResponseSchemas = {
  'engine.abilities': z.strictObject({ files: z.boolean(), commands: z.boolean(), pictures: z.enum(['yes', 'no', 'try']), research: z.boolean(), makePictures: z.boolean() }),
  'toolInstall.list': z.strictObject({
    tools: z.array(z.strictObject({ id: z.enum(INSTALL_TOOL_IDS), name: z.string().max(60), state: z.enum(['installed', 'missing', 'unknown']), line: line.nullable(), updateLine: line.nullable(), needs, page: z.url({ protocol: /^https$/ }) })).max(INSTALL_TOOL_IDS.length),
  }),
  'toolInstall.start': z.union([z.strictObject({ ok: z.literal(true) }), z.strictObject({ ok: z.literal(false), problem: z.enum(INSTALL_PROBLEMS) })]),
  'research.status': z.strictObject({ key: z.boolean() }),
  'research.pasteKey': z.union([z.strictObject({ ok: z.literal(true) }), z.strictObject({ ok: z.literal(false), problem: z.enum(['empty', 'shape', 'refused', 'offline']) })]),
  'research.removeKey': z.strictObject({ key: z.literal(false) }),
  'research.sources': z.strictObject({ sources: z.array(z.strictObject({ n: z.int().min(1), url: z.url().max(2048), title: z.string().max(500), site: z.string().max(255), readAt: z.iso.datetime() })).max(RESEARCH_SOURCES_MAX) }),
  'pictures.status': picturesStatus,
  'pictures.set': picturesStatus,
  'settings.getReadAloud': readAloudSchema,
  'settings.setReadAloud': readAloudSchema,
} as const;
export type ModelToolsChannel = keyof typeof modelToolsRequestSchemas;
export type ModelToolsResponses = { [K in ModelToolsChannel]: z.output<(typeof modelToolsResponseSchemas)[K]> };
```

## 3. Edits to shared files

Unified diffs against the tree of 2026-12-23. If another commit moved the lines, apply the meaning.

### `god-mode.ts`

```diff
--- a/packages/shared/src/god-mode.ts
+++ b/packages/shared/src/god-mode.ts
@@ -1,2 +1,4 @@
 import { z } from 'zod';
+import { JOB_ANSWER_MAX, JOB_GOAL_MAX, JOB_ITEMS_MAX, PARKED_KINDS, jobItemViewSchema } from './job.js';
+import { secretOk } from './paste.js';
 
@@ -19,3 +21,5 @@
 /** How long it may stay on, in minutes; the screen offers these. 60 is the default. */
-export const GOD_MODE_WINDOWS = Object.freeze([15, 60, 240] as const);
+export const GOD_MODE_WINDOWS = Object.freeze([15, 60, 240, 720, 4320] as const);
+/** Past this only engines whose terms allow work with nobody there go on. */
+export const GOD_MODE_ATTENDED_MINUTES = 240;
 export type GodModeWindow = (typeof GOD_MODE_WINDOWS)[number];
@@ -53,3 +57,15 @@
 
+/** Where a session works: this PC, or one computer from machine.list. */
+export const godModeTargetSchema = z.discriminatedUnion('kind', [
+  z.strictObject({ kind: z.literal('pc') }),
+  z.strictObject({ kind: z.literal('machine'), machineId: z.uuid() }),
+]);
+export type GodModeTarget = z.output<typeof godModeTargetSchema>;
+
 export const godModeSessionSchema = z.strictObject({
+  target: godModeTargetSchema,
+  /** paused: the PC restarted; nothing is covered until the person presses Carry on. */
+  status: z.enum(['on', 'paused']),
+  /** Parked steps that wait for the person. */
+  waiting: z.number().int().min(0),
   id: z.string().min(1).max(64),
@@ -74,2 +90,40 @@
 
+export const GOD_ENTRY_KINDS = ['done', 'chose', 'parked', 'refused', 'sent_back', 'snapshot', 'changed', 'keeps_running', 'bought', 'sent'] as const;
+export const GOD_ANSWERS = ['allow', 'done', 'skip', 'text'] as const;
+export const GOD_ENDINGS = ['done', 'window', 'person', 'kill_switch', 'app_closed', 'broken_seal'] as const;
+export const godEntrySchema = z.strictObject({
+  id: z.uuid(),
+  at: z.iso.datetime(),
+  kind: z.enum(GOD_ENTRY_KINDS),
+  /** null once that chat was deleted. */
+  threadId: z.uuid().nullable(),
+  itemPosition: z.number().int().min(0).nullable(),
+  text: z.string().max(300),
+  why: z.string().max(300).nullable(),
+  /** A parked entry only: what is needed, so the window can offer the right button. */
+  parked: z.enum(PARKED_KINDS).nullable(),
+  /** The secret's label, the app's name or the page's site. */
+  about: z.string().max(200).nullable(),
+  /** A page the person can open with godMode.openPage. */
+  hasPage: z.boolean(),
+  answer: z.enum(GOD_ANSWERS).nullable(),
+  snapshotId: z.uuid().nullable(),
+});
+export type GodEntry = z.output<typeof godEntrySchema>;
+export const godReportSchema = z.strictObject({
+  session: godModeSessionSchema,
+  goal: z.string().max(JOB_GOAL_MAX).nullable(),
+  ended: z.enum(GOD_ENDINGS).nullable(),
+  items: z.array(jobItemViewSchema).max(JOB_ITEMS_MAX),
+  entries: z.array(godEntrySchema).max(2000),
+  more: z.boolean(),
+});
+export type GodReport = z.output<typeof godReportSchema>;
+export const godHistorySchema = z.strictObject({
+  sessions: z.array(z.strictObject({ id: z.uuid(), goal: z.string().max(JOB_GOAL_MAX).nullable(), target: godModeTargetSchema, startedAt: z.iso.datetime(), ended: z.enum(GOD_ENDINGS).nullable(), waiting: z.number().int().min(0) })).max(50),
+});
+/** Why godMode.enable was refused. A wrong phrase never gets this far: the request schema refuses it. */
+export const GOD_ERROR_CODES = Object.freeze(['NOT_THAT_PLACE', 'NO_PROGRAMS_THERE', 'ENGINE_NEEDS_YOU'] as const);
+export type GodErrorCode = (typeof GOD_ERROR_CODES)[number];
+
 /** Only the person turns it on or off, from the window; nothing here is on the MCP bridge. */
@@ -79,3 +133,5 @@
     scope: godModeScopeSchema,
-    minutes: z.union([z.literal(15), z.literal(60), z.literal(240)]),
+    /** Left out: this PC. */
+    target: godModeTargetSchema.default({ kind: 'pc' }),
+    minutes: z.union([z.literal(15), z.literal(60), z.literal(240), z.literal(720), z.literal(4320)]),
     untilJobEnd: z.boolean(),
@@ -88,2 +144,13 @@
   'godMode.stop': z.strictObject({ id: z.string().min(1).max(64).optional() }),
+  // Carry on after a restart.
+  'godMode.confirm': z.strictObject({ id: z.uuid() }),
+  'godMode.report': z.strictObject({ id: z.uuid() }),
+  'godMode.history': z.strictObject({ limit: z.number().int().min(1).max(50) }),
+  'godMode.answer': z.union([
+    z.strictObject({ entryId: z.uuid(), answer: z.enum(['allow', 'done', 'skip']) }),
+    z.strictObject({ entryId: z.uuid(), answer: z.literal('text'), text: z.string().trim().min(1).max(JOB_ANSWER_MAX), secretOk }),
+  ]),
+  // Opens a parked sign-in or captcha page in the bots' own browser; the window never sees the address.
+  'godMode.openPage': z.strictObject({ entryId: z.uuid() }),
+  'godMode.restore': z.strictObject({ sessionId: z.uuid(), snapshotId: z.uuid() }),
 } as const;
@@ -94,2 +161,8 @@
   'godMode.stop': godModeStateSchema,
+  'godMode.confirm': godModeStateSchema,
+  'godMode.report': godReportSchema.nullable(),
+  'godMode.history': godHistorySchema,
+  'godMode.answer': z.strictObject({ answered: z.boolean() }),
+  'godMode.openPage': z.strictObject({ opened: z.boolean() }),
+  'godMode.restore': z.strictObject({ putBack: z.number().int().min(0), keptNewer: z.array(z.string().max(1024)).max(200) }),
 } as const;
@@ -97 +170,2 @@
 export type GodModeChannel = keyof typeof godModeRequestSchemas;
+export type GodModeResponses = { [K in GodModeChannel]: z.output<(typeof godModeResponseSchemas)[K]> };
```

### `job.ts`

```diff
--- a/packages/shared/src/job.ts
+++ b/packages/shared/src/job.ts
@@ -1,2 +1,3 @@
 import { z } from 'zod';
+import { secretOk } from './paste.js';
 
@@ -131,2 +132,4 @@
   by: z.enum(JOB_ITEM_BY).optional(),
+  /** God mode: the earlier steps this one needs done first, by index. Left out: it needs none. */
+  after: z.array(z.number().int().min(0).max(JOB_ITEMS_MAX - 1)).max(20).optional(),
 });
@@ -151,2 +154,3 @@
       }
+      if (item.after?.some((n) => n >= index)) ctx.addIssue({ code: 'custom', path: [index, 'after'], message: 'a step waits for earlier steps only' });
       if (planDepth(plan, index) >= JOB_TREE_DEPTH_MAX) {
@@ -169,3 +173,3 @@
  */
-export const BLOCK_KINDS = ['login', 'payment', 'captcha', 'decision', 'cap', 'stuck', 'run_check', 'connect', 'purchase', 'clarify'] as const;
+export const BLOCK_KINDS = ['login', 'payment', 'captcha', 'decision', 'cap', 'stuck', 'run_check', 'connect', 'purchase', 'clarify', 'secret', 'parked', 'god_over'] as const;
 export type BlockKind = (typeof BLOCK_KINDS)[number];
@@ -216,2 +220,5 @@
 export const JOB_ITEM_STATUSES = ['open', 'done', 'failed'] as const;
+/** What a parked step needs. 'step': a command or action the judge parked. */
+export const PARKED_KINDS = ['login', 'captcha', 'payment', 'secret', 'connect', 'decision', 'stuck', 'step'] as const;
+export type ParkedKind = (typeof PARKED_KINDS)[number];
 
@@ -238,2 +245,6 @@
   by: z.enum(JOB_ITEM_BY).optional(),
+  /** God mode: the steps this one waits for, by position; absent when none. */
+  after: z.array(z.number().int().min(0).max(JOB_ITEMS_MAX)).max(20).optional(),
+  /** God mode: parked until the person does their part; absent otherwise. */
+  parked: z.strictObject({ kind: z.enum(PARKED_KINDS), text: z.string().max(300) }).optional(),
 });
@@ -306,2 +317,3 @@
     persist: z.boolean().optional(),
+    secretOk,
   }),
@@ -320,2 +332,5 @@
     approve: z.boolean().optional(),
+    /** God mode: answer this one parked step while the others go on. */
+    position: z.number().int().min(0).max(JOB_ITEMS_MAX).optional(),
+    secretOk,
   }),
```

### `engine.ts`

```diff
--- a/packages/shared/src/engine.ts
+++ b/packages/shared/src/engine.ts
@@ -188,3 +188,3 @@
 export const engineInputSchema = z.discriminatedUnion('type', [
-  z.strictObject({ type: z.literal('approval_decision'), approvalId: id, decision: z.enum(['approve', 'deny']) }),
+  z.strictObject({ type: z.literal('approval_decision'), approvalId: id, decision: z.enum(['approve', 'deny']), note: z.string().min(1).max(500).optional() }),
   z.strictObject({
```

### `yes-rules.ts`

```diff
--- a/packages/shared/src/yes-rules.ts
+++ b/packages/shared/src/yes-rules.ts
@@ -60,5 +60,9 @@
  */
-export const autoReviewSettingSchema = z.strictObject({ enabled: z.boolean() });
+export const autoReviewSettingSchema = z.strictObject({
+  enabled: z.boolean(),
+  /** The review may also let a low-risk step run. Off by default; never a send, a payment, a delete or a post. */
+  allowLow: z.boolean().default(false),
+});
 export type AutoReviewSetting = z.infer<typeof autoReviewSettingSchema>;
-export const DEFAULT_AUTO_REVIEW: AutoReviewSetting = Object.freeze({ enabled: false });
+export const DEFAULT_AUTO_REVIEW: AutoReviewSetting = Object.freeze({ enabled: false, allowLow: false });
 
```

### `always-allow.ts`

```diff
--- a/packages/shared/src/always-allow.ts
+++ b/packages/shared/src/always-allow.ts
@@ -23,3 +23,3 @@
  */
-export const ALLOW_RULE_EFFECTS = ['allow', 'ask'] as const;
+export const ALLOW_RULE_EFFECTS = ['allow', 'ask', 'never'] as const;
 export type AllowRuleEffect = (typeof ALLOW_RULE_EFFECTS)[number];
@@ -53,3 +53,3 @@
   // `*` (any tool, any bot) is for Ask first only: an Always allow rule is always narrow.
-  .refine((rule) => rule.effect === 'ask' || (rule.botId !== ALLOW_ANY && rule.scope.tool !== ALLOW_ANY), {
+  .refine((rule) => rule.effect !== 'allow' || (rule.botId !== ALLOW_ANY && rule.scope.tool !== ALLOW_ANY), {
     message: 'an Always allow rule names one tool and one bot',
@@ -65,2 +65,4 @@
   'settings.addAskRule': z.strictObject({ botId: z.string().min(1).max(ALLOW_BOT_MAX).nullable(), scope: allowScopeSchema }),
+  // The step never runs, in God mode too.
+  'settings.addNeverRule': z.strictObject({ botId: z.string().min(1).max(ALLOW_BOT_MAX).nullable(), scope: allowScopeSchema }),
 } as const;
```

### `approval.ts`

```diff
--- a/packages/shared/src/approval.ts
+++ b/packages/shared/src/approval.ts
@@ -15,2 +15,5 @@
   risk: approvalRequestEventSchema.shape.risk,
+  /** Set when the request asked for the whole family: the chat it waits in, and the role's name. */
+  threadId: z.uuid().optional(),
+  roleLabel: z.string().max(60).optional(),
 });
```

### `room.ts`

```diff
--- a/packages/shared/src/room.ts
+++ b/packages/shared/src/room.ts
@@ -10,2 +10,3 @@
 export const ROOM_NAME_MAX = 60;
+export const ROOM_PICKS = ['lead', 'best'] as const;
 /** Every live bot may sit in one room. */
@@ -75,2 +76,3 @@
   capDaily: capDaily.optional(),
+  pick: z.enum(ROOM_PICKS).optional(),
 };
@@ -112,2 +114,4 @@
   capDaily,
+  /** best: with nobody named, the member whose job fits the words; lead: the room's owner. */
+  pick: z.enum(ROOM_PICKS),
   createdAt: z.string().max(64),
```

### `queue.ts`

```diff
--- a/packages/shared/src/queue.ts
+++ b/packages/shared/src/queue.ts
@@ -1,2 +1,3 @@
 import { z } from 'zod';
+import { secretOk } from './paste.js';
 
@@ -32,2 +33,3 @@
       .refine((t) => t.trim().length > 0, { message: 'Message is empty' }),
+    secretOk,
   }),
@@ -44,2 +46,3 @@
       .refine((t) => t.trim().length > 0, { message: 'Message is empty' }),
+    secretOk,
   }),
```

### `composer.ts`

```diff
--- a/packages/shared/src/composer.ts
+++ b/packages/shared/src/composer.ts
@@ -1,2 +1,4 @@
 import { z } from 'zod';
+import { folderPath, folderRootId } from './library.js';
+import { sheetBookSchema } from './sheets.js';
 
@@ -27,3 +29,3 @@
 /** Formats the viewer opens. */
-export const FILE_VIEW_FORMATS = ['csv', 'tsv', 'text', 'markdown', 'json', 'pdf'] as const;
+export const FILE_VIEW_FORMATS = ['csv', 'tsv', 'text', 'markdown', 'json', 'pdf', 'sheet', 'image'] as const;
 export type FileViewFormat = (typeof FILE_VIEW_FORMATS)[number];
@@ -41,3 +43,3 @@
  */
-export const FILE_VIEW_PROBLEMS = ['gone', 'outside', 'too_large', 'not_supported', 'unreadable', 'canceled', 'changed', 'unwritable'] as const;
+export const FILE_VIEW_PROBLEMS = ['gone', 'outside', 'too_large', 'not_supported', 'unreadable', 'canceled', 'changed', 'unwritable', 'locked_file'] as const;
 export type FileViewProblem = (typeof FILE_VIEW_PROBLEMS)[number];
@@ -45,3 +47,3 @@
 export const FILE_VIEW_FRAME_PREFIX = 'app://majarra/frames/';
-const FRAME_URL = /^app:\/\/majarra\/frames\/[0-9a-f-]{36}(?:\.pdf)?$/;
+const FRAME_URL = /^app:\/\/majarra\/frames\/[0-9a-f-]{36}(?:\.pdf|\.png|\.jpg|\.webp)?$/;
 
@@ -61,2 +63,4 @@
   savesAs: z.boolean(),
+  /** A 'sheet' only: the open book. `text` is then empty and `token` is the book's. */
+  book: sheetBookSchema.optional(),
 });
@@ -93,2 +97,4 @@
     z.strictObject({ pick: z.literal(true) }),
+    z.strictObject({ libraryId: z.uuid() }),
+    z.strictObject({ root: folderRootId, path: folderPath.min(1) }),
   ]),
```

### `model-team.ts`

```diff
--- a/packages/shared/src/model-team.ts
+++ b/packages/shared/src/model-team.ts
@@ -1,3 +1,4 @@
 import { z } from 'zod';
-import { AVAILABLE_BOT_ENGINES, isBotModelId, type BotEngine } from './bot.js';
+import { AVAILABLE_BOT_ENGINES, botFallbacksSchema, fallbackRepeatsMain, isBotModelId, type BotEngine } from './bot.js';
+import { secretOk } from './paste.js';
 import { PIPELINE_GOAL_MAX } from './pipeline.js';
@@ -12,4 +13,4 @@
 
-export const TEAM_ROLE_KINDS = Object.freeze(['planner', 'builder', 'reviewer', 'researcher', 'custom'] as const);
-export type TeamRoleKind = (typeof TEAM_ROLE_KINDS)[number];
+export const OLD_TEAM_ROLE_KINDS = Object.freeze(['planner', 'builder', 'reviewer', 'researcher', 'custom'] as const);
+export type OldTeamRoleKind = (typeof OLD_TEAM_ROLE_KINDS)[number];
 
@@ -19,4 +20,4 @@
 
-export const TEAM_ROLES_MIN = 2;
-export const TEAM_ROLES_MAX = 5;
+export const OLD_TEAM_ROLES_MIN = 2;
+export const OLD_TEAM_ROLES_MAX = 5;
 export const TEAM_NAME_MAX = 60;
@@ -62,5 +63,5 @@
 
-export const teamRoleSchema = z
+export const oldTeamRoleSchema = z
   .strictObject({
-    kind: z.enum(TEAM_ROLE_KINDS),
+    kind: z.enum(OLD_TEAM_ROLE_KINDS),
     /** A name of the person's own for a custom role; '' for the named kinds. */
@@ -77,6 +78,6 @@
   .refine((r) => r.effort === null || engineEffort(r.engine, r.effort) !== null, { message: 'This engine has no such effort', path: ['effort'] });
-export type TeamRole = z.infer<typeof teamRoleSchema>;
+export type OldTeamRole = z.infer<typeof oldTeamRoleSchema>;
 
 const teamName = z.string().trim().min(1).max(TEAM_NAME_MAX).regex(ONE_LINE);
-const teamRoles = z.array(teamRoleSchema).min(TEAM_ROLES_MIN).max(TEAM_ROLES_MAX);
+const teamRoles = z.array(oldTeamRoleSchema).min(OLD_TEAM_ROLES_MIN).max(OLD_TEAM_ROLES_MAX);
 
@@ -87,3 +88,3 @@
   botId: z.uuid(),
-  roles: z.array(teamRoleSchema),
+  roles: z.array(oldTeamRoleSchema),
   createdAt: z.string(),
@@ -126,4 +127,4 @@
 
-export const TEAM_RUN_STATUSES = Object.freeze(['running', 'done', 'error', 'cancelled', 'budget', 'cap', 'sent_back_limit'] as const);
-export const TEAM_ROLE_RUN_STATUSES = Object.freeze(['not_started', 'running', 'done', 'error', 'cancelled', 'budget', 'cap'] as const);
+export const TEAM_RUN_STATUSES = Object.freeze(['running', 'done', 'error', 'cancelled', 'budget', 'cap', 'sent_back_limit', 'interrupted', 'refused'] as const);
+export const TEAM_ROLE_RUN_STATUSES = Object.freeze(['not_started', 'running', 'done', 'error', 'cancelled', 'budget', 'cap', 'interrupted'] as const);
 
@@ -131,3 +132,3 @@
 export const teamRoleRunSchema = z.strictObject({
-  kind: z.enum(TEAM_ROLE_KINDS),
+  kind: z.enum(OLD_TEAM_ROLE_KINDS),
   label: z.string(),
@@ -172,3 +173,3 @@
   'team.estimate': z.strictObject({ roles: teamRoles }),
-  'team.run': z.strictObject({ teamId: z.uuid(), goal: z.string().trim().min(1).max(TEAM_GOAL_MAX) }),
+  'team.run': z.strictObject({ teamId: z.uuid(), goal: z.string().trim().min(1).max(TEAM_GOAL_MAX), secretOk }),
   'team.runs': z.strictObject({ teamId: z.uuid() }),
@@ -183,3 +184,3 @@
   'team.estimate': teamEstimateSchema,
-  'team.run': z.strictObject({ runId: z.uuid(), threadIds: z.array(z.uuid()).min(TEAM_ROLES_MIN).max(TEAM_ROLES_MAX) }),
+  'team.run': z.strictObject({ runId: z.uuid(), threadIds: z.array(z.uuid()).min(1).max(13) }),
   'team.runs': z.strictObject({ runs: z.array(teamRunSchema) }),
@@ -190 +191,71 @@
 export type ModelTeamResponses = { [K in keyof typeof modelTeamResponseSchemas]: z.output<(typeof modelTeamResponseSchemas)[K]> };
+
+/** A team as the person designs it (orchestra). `oldTeamRoleSchema` above only reads what was saved before. */
+export const TEAM_ROLE_KINDS = Object.freeze(['planner', 'builder', 'executor', 'reviewer', 'researcher', 'merger', 'sidekick', 'custom'] as const);
+export type TeamRoleKind = (typeof TEAM_ROLE_KINDS)[number];
+export const TEAM_STYLES = Object.freeze(['work', 'compare'] as const);
+export const TEAM_ROLES_MIN = 1;
+export const TEAM_ROLES_MAX = 12;
+export const TEAM_PARALLEL_MAX = 4;
+export const TEAM_PART_MAX = 500;
+export const TEAM_MINUTES_MAX = 240;
+export const TEAM_SEND_BACKS_MAX = 5;
+export const TEAM_SEND_BACKS_DEFAULT = 2;
+export const TEAM_ASKS_MAX = 30;
+export const TEAM_ASKS_DEFAULT = 10;
+
+export const teamRoleKind = z.enum(TEAM_ROLE_KINDS);
+export const teamRoleId = z.string().regex(/^[a-z0-9]{1,12}$/);
+export const teamRoleSchema = z
+  .strictObject({
+    id: teamRoleId,
+    kind: teamRoleKind,
+    label: z.string().trim().min(1).max(TEAM_ROLE_LABEL_MAX).regex(ONE_LINE),
+    /** What it does, in the person's words; null: what its kind says. */
+    part: z.string().trim().min(1).max(TEAM_PART_MAX).nullable(),
+    /** null: the chat's own bot. */
+    botId: z.uuid().nullable(),
+    engine: z.enum(AVAILABLE_BOT_ENGINES),
+    model: z.string().refine(isBotModelId, { message: 'Not a model name' }).nullable(),
+    effort: z.enum(TEAM_EFFORTS).nullable(),
+    /** The step it works in; the same number is side by side; null only for the sidekick. */
+    stage: z.number().int().min(0).max(TEAM_ROLES_MAX - 1).nullable(),
+    reviews: z.strictObject({ sendBacks: z.number().int().min(1).max(TEAM_SEND_BACKS_MAX) }).nullable(),
+    backups: botFallbacksSchema,
+    capUsd: z.number().finite().positive().max(TEAM_CAP_MAX_USD).nullable(),
+    minutes: z.number().int().min(1).max(TEAM_MINUTES_MAX).nullable(),
+  })
+  .refine((r) => (r.kind === 'sidekick') === (r.stage === null), { message: 'Only the sidekick has no step', path: ['stage'] })
+  .refine((r) => r.effort === null || engineEffort(r.engine, r.effort) !== null, { message: 'This engine has no such effort', path: ['effort'] })
+  .refine((r) => !fallbackRepeatsMain(r, r.backups), { message: 'A backup repeats the main pick', path: ['backups'] });
+export type TeamRole = z.output<typeof teamRoleSchema>;
+
+export const teamDraftSchema = z
+  .strictObject({
+    id: z.uuid().optional(),
+    name: teamName,
+    botId: z.uuid(),
+    style: z.enum(TEAM_STYLES),
+    /** A short message goes to the sidekick alone. */
+    quick: z.boolean(),
+    asks: z.number().int().min(1).max(TEAM_ASKS_MAX),
+    roles: z.array(teamRoleSchema).min(TEAM_ROLES_MIN).max(TEAM_ROLES_MAX),
+  })
+  .superRefine((team, ctx) => {
+    const bad = (message: string, index?: number): void => ctx.addIssue({ code: 'custom', path: index === undefined ? ['roles'] : ['roles', index], message });
+    const stages = team.roles.flatMap((r) => (r.stage === null ? [] : [r.stage]));
+    if (stages.length === 0) bad('A team needs a step');
+    if (Math.max(-1, ...stages) + 1 !== new Set(stages).size) bad('Steps run from 0 with no gap');
+    const sidekicks = team.roles.filter((r) => r.kind === 'sidekick').length;
+    if (sidekicks > 1) bad('One sidekick at most');
+    if (team.quick && sidekicks === 0) bad('Quick answers need a sidekick');
+    const ids = new Set<string>();
+    const labels = new Set<string>();
+    team.roles.forEach((r, i) => {
+      if (r.reviews !== null && r.stage === 0) bad('Nothing comes before this review', i);
+      if (ids.has(r.id) || labels.has(r.label.toLowerCase())) bad('Two roles share a name', i);
+      ids.add(r.id);
+      labels.add(r.label.toLowerCase());
+    });
+  });
+export type TeamDraft = z.output<typeof teamDraftSchema>;
```

### `thread.ts`

```diff
--- a/packages/shared/src/thread.ts
+++ b/packages/shared/src/thread.ts
@@ -1 +1,9 @@
+import type { BoardResponses } from './board.js';
+import type { ChatEssentialsResponses } from './chat-essentials.js';
+import type { GodModeResponses } from './god-mode.js';
+import type { LibraryResponses } from './library.js';
+import type { TeamEffort } from './model-team.js';
+import type { ModelToolsResponses } from './model-tools.js';
+import type { SheetResponses } from './sheets.js';
+import type { OrchestraResponses, ReplyWhy } from './team-live.js';
 import type { ApiEngineId, Bot, BotDeleteResponse, BotDraft, BotListResponse, ChatMode } from './bot.js';
@@ -137,2 +145,12 @@
   parentThreadId?: string;
+  /** The chat's own engine and thinking level; absent keeps the bot's. */
+  engine?: string;
+  effort?: TeamEffort;
+  pinnedAt?: string;
+  archivedAt?: string;
+  planMode?: true;
+  /** The team this chat works with. */
+  teamId?: string;
+  /** The chat and message this one was made from (Try again, Fork from here, edit). */
+  forkedFrom?: { threadId: string; messageId: string };
 }
@@ -156,2 +174,4 @@
   steering?: true;
+  /** Why this reply came from another model or bot than the chat's own; absent otherwise. */
+  why?: ReplyWhy;
 }
@@ -162,2 +182,4 @@
   hasMore: boolean;
+  /** Newer messages exist after this page: only on a page opened with `around`. */
+  newer?: true;
   /**
@@ -207,3 +229,4 @@
   thread: ThreadSummary;
-  message: ThreadMessage;
+  /** null when the request had no text: nothing was sent. */
+  message: ThreadMessage | null;
 }
@@ -211,3 +234,5 @@
 /** What each channel's handler resolves to, so main and renderer agree on response shapes. */
-export interface IpcResponses extends ModelTeamResponses, MachineResponses {
+export interface IpcResponses
+  extends ModelTeamResponses, MachineResponses, OrchestraResponses, BoardResponses, SheetResponses, LibraryResponses, ChatEssentialsResponses, ModelToolsResponses, GodModeResponses {
+  'settings.addNeverRule': AddAskRuleResponse;
   'app.ping': AppPingResponse;
@@ -467,5 +492,2 @@
   'pc.stop': PcState;
-  'godMode.get': GodModeState;
-  'godMode.enable': GodModeState;
-  'godMode.stop': GodModeState;
   'askBar.get': AskBarState;
```

### `ipc.ts`

```diff
--- a/packages/shared/src/ipc.ts
+++ b/packages/shared/src/ipc.ts
@@ -1,2 +1,11 @@
 import { z } from 'zod';
+import { boardRequestSchemas } from './board.js';
+import { chatEssentialsRequestSchemas } from './chat-essentials.js';
+import { libraryRequestSchemas } from './library.js';
+import { modelToolsRequestSchemas } from './model-tools.js';
+import { TEAM_EFFORTS } from './model-team.js';
+import { AVAILABLE_BOT_ENGINES } from './bot.js';
+import { secretOk } from './paste.js';
+import { sheetRequestSchemas } from './sheets.js';
+import { orchestraRequestSchemas } from './team-live.js';
 import { MAX_CLIPBOARD_TEXT, type IpcChannelName } from './channels.js';
@@ -99,4 +108,6 @@
       before: z.uuid().optional(),
+      around: z.uuid().optional(),
     })
-    .refine((p) => p.before === undefined || p.limit !== undefined, { message: 'A cursor needs a page size' }),
+    .refine((p) => (p.before === undefined && p.around === undefined) || p.limit !== undefined, { message: 'A cursor needs a page size' })
+    .refine((p) => p.before === undefined || p.around === undefined, { message: 'One cursor at a time' }),
   'thread.send': z.strictObject({
@@ -107,2 +118,5 @@
     attachments: attachmentIdsSchema.optional(),
+    // Add the research note to this one turn.
+    research: z.literal(true).optional(),
+    secretOk,
   }),
@@ -113,3 +127,4 @@
     messageId: z.uuid(),
-    text: z.string().max(MAX_TEXT).refine((t) => t.trim().length > 0, { message: 'Message is empty' }),
+    text: z.string().max(MAX_TEXT).refine((t) => t.trim().length > 0, { message: 'Message is empty' }).optional(),
+    secretOk,
   }),
@@ -119,2 +134,5 @@
     model: z.string().refine(isBotModelId, { message: 'Not a model id' }).nullable(),
+    // Left out: unchanged. null: the bot's own engine, or the engine's own level.
+    engine: z.enum(AVAILABLE_BOT_ENGINES).nullable().optional(),
+    effort: z.enum(TEAM_EFFORTS).nullable().optional(),
   }),
@@ -154,3 +172,3 @@
   // cards again after a thread switch or reload. Only the thread id.
-  'approval.listPending': z.strictObject({ threadId }),
+  'approval.listPending': z.strictObject({ threadId, family: z.literal(true).optional() }),
   // An opened tool row's full input (P1.5-F2). Only the tool run id from the history page.
@@ -257,2 +275,8 @@
   ...machineRequestSchemas,
+  ...orchestraRequestSchemas,
+  ...boardRequestSchemas,
+  ...sheetRequestSchemas,
+  ...libraryRequestSchemas,
+  ...chatEssentialsRequestSchemas,
+  ...modelToolsRequestSchemas,
 } as const satisfies Record<IpcChannelName, z.ZodType>;
```

`index.ts`: `teamDraftSchema`, `oldTeamRoleSchema`, `type OldTeamRole`, `type OldTeamRoleKind` and every other new export of `god-mode.ts`, `job.ts`, `room.ts` and `model-team.ts` join the lists that file already has. `packages/core/src/team/model-teams.ts` and `apps/desktop/main/src/handlers.ts` rename `teamRoleSchema`, `TeamRole` and `TeamRoleKind` to the `old` names; so do the old cases in `packages/shared/test/model-team.test.ts` and `packages/core/test/team/model-teams.test.ts`.

**Two shapes that change later, each with one owner:**

- **Orchestra Task 1** moves the six `team.*` channels from the old role shape to the new one and deletes the `old` names from everything but `readTeamRoles`. Final shapes: `team.save` takes `teamDraftSchema`; `team.estimate` takes `{ roles: teamRoleSchema[1..12] }`; `modelTeamSchema` is `{ id, name, botId, style, quick, asks, roles: teamRoleSchema[], createdAt, updatedAt }`; `teamRunSchema` gains `threadId: uuid | null` and `kept: roleId | null`, and `teamId` becomes nullable; `teamRoleRunSchema.kind` takes the new kinds and it gains `roleId`, `stage`. A pack is `version: 2` with `style`, `quick` and `asks`; version 1 still imports. `PIPELINE_GOAL_MAX` moves into `model-team.ts` before `pipeline.ts` goes.
- **Sheets Task 8** adds these to `documents.ts` in the same commit as the writers that draw them. They are not in the contract commit, because a bot could then ask for a table no writer can write:

```ts
const documentImagePath = z.string().trim().min(5).max(DOCUMENT_PATH_MAX).regex(/\.(?:png|jpe?g)$/i);
// documentBlockSchema gains
z.strictObject({ kind: z.literal('table'), header: z.array(z.string().max(300)).min(1).max(12), rows: z.array(z.array(z.string().max(1000)).max(12)).min(1).max(200) }),
z.strictObject({ kind: z.literal('image'), path: documentImagePath, alt: z.string().trim().min(1).max(300) }),
// slideSchema gains
image: z.strictObject({ path: documentImagePath, alt: z.string().trim().min(1).max(300) }).optional(),
// documentSpecSchema gains
look: z.enum(['plain', 'blue', 'green', 'red']).optional(),
```

## 4. Requests and responses of old channels that grow

| Channel | New in the request | New in the response |
|---|---|---|
| `godMode.enable` | `target` (left out: this PC), minutes 720 and 4320 | session gains `target`, `status`, `waiting` |
| `thread.list` | `archived?: boolean`: true lists the archived chats and no others, the last one put away on top | |
| `thread.get` | `around` (with `limit`, not with `before`) | `newer?: true` |
| `thread.get` (`lastRunError`), `run.event` (`error`) | | codes `TEAM_LIMIT` (a limit the person set stopped a role) and `TEAM_REFUSED` (an engine's terms did not let a role work) |
| `thread.send` | `research?: true`, `secretOk?: true` | |
| `thread.fork` | `text` may be left out: the fork keeps that message and sends nothing | `message` is null then |
| `thread.setModel` | `engine?`, `effort?`: left out is unchanged, null is the bot's own | `ThreadSummary` |
| `approval.listPending` | `family?: true` | each item may have `threadId`, `roleLabel` |
| `room.update` | `pick?: 'lead' or 'best'` | a room has `pick` |
| `job.start`, `job.answer`, `team.run`, `thread.queue.add`, `thread.queue.steer` | `secretOk?: true`; `job.answer` also `position?`; `job.start` also `tries?` (1 to 1000 or `'no_limit'`) | job items may have `after`, `parked` |
| `fileView.open` | `{ libraryId }` or `{ root, path }` | format `sheet` with `book`, format `image`, problem `locked_file` |
| `settings.setAutoReview` | `allowLow?: boolean` | `allowLow` |
| `ThreadSummary`, `ThreadMessage` | | `engine`, `effort`, `pinnedAt`, `archivedAt`, `planMode`, `teamId`, `forkedFrom`; `why` |

## 5. Migrations v59 to v64

Each block is one file `packages/core/src/store/schema-v<n>.ts` exporting `SCHEMA_V<n>` in the shape of `schema-v55.ts`, added to `MIGRATIONS` in order. Names: 59 `god-mode-sessions`, 60 `orchestra`, 61 `boards`, 62 `library-and-sheets`, 63 `chat-essentials`, 64 `chat-source`.

- A team run left `running` becomes `interrupted` in v60. Going down turns `interrupted` and `refused` into `error` and drops runs with no team and positions above 4, because the old CHECKs cannot hold them.
- `forked_from_thread_id` has no foreign key on purpose: a fork keeps where it came from after the first chat is erased. (SQLite here can drop a column with a foreign key; that was not the reason.)
- `library_fts.rowid` is `library_item.seq`. The store writes the index row; the trigger removes it.
- `god_session.machine_id` has no foreign key: a report must outlive a removed machine.

### v59 `god-mode-sessions`

```sql v59.up
CREATE TABLE god_session (
  id TEXT PRIMARY KEY,
  scope_kind TEXT NOT NULL CHECK (scope_kind IN ('chat', 'bot')),
  thread_id TEXT REFERENCES thread(id) ON DELETE CASCADE,
  bot_id TEXT REFERENCES bot(id) ON DELETE CASCADE,
  job_id TEXT REFERENCES goal_job(id) ON DELETE SET NULL,
  target_kind TEXT NOT NULL CHECK (target_kind IN ('pc', 'machine')),
  machine_id TEXT,
  started_at TEXT NOT NULL,
  ends_at TEXT NOT NULL,
  left_ms INTEGER CHECK (left_ms IS NULL OR left_ms >= 0),
  until_job_end INTEGER NOT NULL CHECK (until_job_end IN (0, 1)),
  cap REAL NOT NULL CHECK (cap >= 0),
  currency TEXT NOT NULL CHECK (length(currency) = 3),
  spent REAL NOT NULL DEFAULT 0 CHECK (spent >= 0),
  status TEXT NOT NULL CHECK (status IN ('on', 'paused', 'ended')),
  ended TEXT CHECK (ended IS NULL OR ended IN ('done', 'window', 'person', 'kill_switch', 'app_closed', 'broken_seal')),
  ended_at TEXT,
  heartbeat_at TEXT NOT NULL,
  boot_id TEXT NOT NULL CHECK (length(boot_id) <= 100),
  app_version TEXT NOT NULL CHECK (length(app_version) <= 40),
  seal TEXT NOT NULL CHECK (length(seal) = 64),
  CHECK ((scope_kind = 'chat') = (thread_id IS NOT NULL)),
  CHECK ((scope_kind = 'bot') = (bot_id IS NOT NULL)),
  CHECK ((target_kind = 'machine') = (machine_id IS NOT NULL)),
  CHECK ((status = 'ended') = (ended IS NOT NULL))
) STRICT;
CREATE INDEX god_session_open ON god_session(status) WHERE status <> 'ended';
CREATE INDEX god_session_started ON god_session(started_at DESC);
CREATE INDEX god_session_thread ON god_session(thread_id) WHERE thread_id IS NOT NULL;
CREATE INDEX god_session_bot ON god_session(bot_id) WHERE bot_id IS NOT NULL;
CREATE INDEX god_session_job ON god_session(job_id) WHERE job_id IS NOT NULL;
CREATE TABLE god_entry (
  id TEXT PRIMARY KEY,
  session_id TEXT NOT NULL REFERENCES god_session(id) ON DELETE CASCADE,
  at TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('done', 'chose', 'parked', 'refused', 'sent_back', 'snapshot', 'changed', 'keeps_running', 'bought', 'sent')),
  thread_id TEXT REFERENCES thread(id) ON DELETE SET NULL,
  item_position INTEGER CHECK (item_position IS NULL OR item_position >= 0),
  text TEXT NOT NULL CHECK (length(text) <= 300),
  why TEXT CHECK (why IS NULL OR length(why) <= 300),
  parked TEXT CHECK (parked IS NULL OR parked IN ('login', 'captcha', 'payment', 'secret', 'connect', 'decision', 'stuck', 'step')),
  about TEXT CHECK (about IS NULL OR length(about) <= 200),
  page_url TEXT CHECK (page_url IS NULL OR length(page_url) <= 2048),
  fingerprint TEXT CHECK (fingerprint IS NULL OR length(fingerprint) = 64),
  answer TEXT CHECK (answer IS NULL OR answer IN ('allow', 'done', 'skip', 'text')),
  answer_text TEXT CHECK (answer_text IS NULL OR length(answer_text) <= 2000),
  snapshot_json TEXT CHECK (snapshot_json IS NULL OR (json_valid(snapshot_json) AND length(snapshot_json) <= 4000)),
  CHECK ((kind = 'parked') = (parked IS NOT NULL))
) STRICT;
CREATE INDEX god_entry_session ON god_entry(session_id, at);
CREATE INDEX god_entry_thread ON god_entry(thread_id) WHERE thread_id IS NOT NULL;
ALTER TABLE goal_item ADD COLUMN after_json TEXT NOT NULL DEFAULT '[]' CHECK (length(after_json) <= 1000);
ALTER TABLE goal_item ADD COLUMN parked_json TEXT CHECK (parked_json IS NULL OR length(parked_json) <= 1000);
ALTER TABLE goal_item ADD COLUMN answer TEXT CHECK (answer IS NULL OR length(answer) <= 2000);
```

```sql v59.down
ALTER TABLE goal_item DROP COLUMN answer;
ALTER TABLE goal_item DROP COLUMN parked_json;
ALTER TABLE goal_item DROP COLUMN after_json;
DROP TABLE god_entry;
DROP TABLE god_session;
```

### v60 `orchestra`

```sql v60.up
ALTER TABLE model_team ADD COLUMN style TEXT NOT NULL DEFAULT 'work' CHECK (style IN ('work', 'compare'));
ALTER TABLE model_team ADD COLUMN quick INTEGER NOT NULL DEFAULT 0 CHECK (quick IN (0, 1));
ALTER TABLE model_team ADD COLUMN asks INTEGER NOT NULL DEFAULT 10 CHECK (asks BETWEEN 1 AND 30);
CREATE TABLE model_team_role_run_keep AS SELECT * FROM model_team_role_run;
DROP TABLE model_team_role_run;
CREATE TABLE model_team_run_v60 (
  id TEXT PRIMARY KEY,
  team_id TEXT REFERENCES model_team(id) ON DELETE SET NULL,
  thread_id TEXT REFERENCES thread(id) ON DELETE SET NULL,
  run_id TEXT REFERENCES run(id) ON DELETE SET NULL,
  team_json TEXT CHECK (team_json IS NULL OR (json_valid(team_json) AND length(team_json) <= 48000)),
  prompt_hash TEXT CHECK (prompt_hash IS NULL OR length(prompt_hash) = 64),
  asks_used INTEGER NOT NULL DEFAULT 0 CHECK (asks_used >= 0),
  kept_position INTEGER CHECK (kept_position IS NULL OR kept_position BETWEEN 0 AND 11),
  resumed_from TEXT REFERENCES model_team_run_v60(id) ON DELETE SET NULL,
  status TEXT NOT NULL CHECK (status IN ('running', 'done', 'error', 'cancelled', 'budget', 'cap', 'sent_back_limit', 'interrupted', 'refused')),
  sent_back INTEGER NOT NULL DEFAULT 0 CHECK (sent_back >= 0),
  started_at TEXT NOT NULL,
  ended_at TEXT
) STRICT;
INSERT INTO model_team_run_v60 (id, team_id, status, sent_back, started_at, ended_at)
  SELECT id, team_id, CASE status WHEN 'running' THEN 'interrupted' ELSE status END, sent_back, started_at, COALESCE(ended_at, CASE status WHEN 'running' THEN started_at END) FROM model_team_run;
DROP TABLE model_team_run;
ALTER TABLE model_team_run_v60 RENAME TO model_team_run;
CREATE INDEX model_team_run_team ON model_team_run(team_id, started_at DESC);
CREATE INDEX model_team_run_thread ON model_team_run(thread_id, started_at DESC) WHERE thread_id IS NOT NULL;
CREATE INDEX model_team_run_run ON model_team_run(run_id) WHERE run_id IS NOT NULL;
CREATE INDEX model_team_run_resumed ON model_team_run(resumed_from) WHERE resumed_from IS NOT NULL;
CREATE TABLE model_team_role_run (
  team_run_id TEXT NOT NULL REFERENCES model_team_run(id) ON DELETE CASCADE,
  position INTEGER NOT NULL CHECK (position BETWEEN 0 AND 11),
  stage INTEGER CHECK (stage IS NULL OR stage BETWEEN 0 AND 11),
  role_json TEXT NOT NULL CHECK (length(role_json) <= 4000),
  thread_id TEXT NOT NULL REFERENCES thread(id) ON DELETE CASCADE,
  estimate_json TEXT NOT NULL CHECK (length(estimate_json) <= 4000),
  status TEXT NOT NULL CHECK (status IN ('not_started', 'running', 'done', 'error', 'cancelled', 'budget', 'cap', 'interrupted')),
  state TEXT NOT NULL CHECK (state IN ('waiting', 'working', 'needs_you', 'asking', 'done', 'sent_back', 'stopped', 'limit', 'failed')),
  cost_usd REAL CHECK (cost_usd IS NULL OR cost_usd >= 0),
  list_usd REAL CHECK (list_usd IS NULL OR list_usd >= 0),
  seconds REAL CHECK (seconds IS NULL OR seconds >= 0),
  turns INTEGER NOT NULL DEFAULT 0 CHECK (turns >= 0),
  PRIMARY KEY (team_run_id, position)
) STRICT;
INSERT INTO model_team_role_run (team_run_id, position, stage, role_json, thread_id, estimate_json, status, state, cost_usd, list_usd, seconds, turns)
  SELECT team_run_id, position, position, role_json, thread_id, estimate_json,
    CASE status WHEN 'running' THEN 'interrupted' ELSE status END,
    CASE status WHEN 'not_started' THEN 'waiting' WHEN 'done' THEN 'done' WHEN 'error' THEN 'failed' WHEN 'budget' THEN 'limit' WHEN 'cap' THEN 'limit' ELSE 'stopped' END,
    cost_usd, list_usd, seconds, turns FROM model_team_role_run_keep;
DROP TABLE model_team_role_run_keep;
CREATE INDEX model_team_role_run_thread ON model_team_role_run(thread_id);
CREATE TABLE model_team_turn (
  run_id TEXT PRIMARY KEY REFERENCES run(id) ON DELETE CASCADE,
  team_run_id TEXT NOT NULL,
  position INTEGER NOT NULL,
  FOREIGN KEY (team_run_id, position) REFERENCES model_team_role_run(team_run_id, position) ON DELETE CASCADE
) STRICT;
CREATE INDEX model_team_turn_role ON model_team_turn(team_run_id, position);
ALTER TABLE thread ADD COLUMN team_id TEXT REFERENCES model_team(id) ON DELETE SET NULL;
ALTER TABLE thread ADD COLUMN fallbacks_json TEXT CHECK (fallbacks_json IS NULL OR length(fallbacks_json) <= 1000);
CREATE INDEX thread_team ON thread(team_id) WHERE team_id IS NOT NULL;
ALTER TABLE room ADD COLUMN pick TEXT NOT NULL DEFAULT 'lead' CHECK (pick IN ('lead', 'best'));
ALTER TABLE run ADD COLUMN why_json TEXT CHECK (why_json IS NULL OR length(why_json) <= 500);
```

```sql v60.down
ALTER TABLE run DROP COLUMN why_json;
ALTER TABLE room DROP COLUMN pick;
DROP INDEX thread_team;
ALTER TABLE thread DROP COLUMN fallbacks_json;
ALTER TABLE thread DROP COLUMN team_id;
DROP TABLE model_team_turn;
CREATE TABLE model_team_role_run_keep AS SELECT * FROM model_team_role_run
  WHERE position <= 4 AND team_run_id IN (SELECT id FROM model_team_run WHERE team_id IS NOT NULL);
DROP TABLE model_team_role_run;
CREATE TABLE model_team_run_v53 (
  id TEXT PRIMARY KEY,
  team_id TEXT NOT NULL REFERENCES model_team(id) ON DELETE CASCADE,
  status TEXT NOT NULL CHECK (status IN ('running', 'done', 'error', 'cancelled', 'budget', 'cap', 'sent_back_limit')),
  sent_back INTEGER NOT NULL DEFAULT 0 CHECK (sent_back >= 0),
  started_at TEXT NOT NULL,
  ended_at TEXT
) STRICT;
INSERT INTO model_team_run_v53 (id, team_id, status, sent_back, started_at, ended_at)
  SELECT id, team_id, CASE status WHEN 'interrupted' THEN 'error' WHEN 'refused' THEN 'error' ELSE status END, sent_back, started_at, ended_at FROM model_team_run WHERE team_id IS NOT NULL;
DROP TABLE model_team_run;
ALTER TABLE model_team_run_v53 RENAME TO model_team_run;
CREATE INDEX model_team_run_team ON model_team_run(team_id, started_at DESC);
CREATE TABLE model_team_role_run (
  team_run_id TEXT NOT NULL REFERENCES model_team_run(id) ON DELETE CASCADE,
  position INTEGER NOT NULL CHECK (position BETWEEN 0 AND 4),
  role_json TEXT NOT NULL CHECK (length(role_json) <= 4000),
  thread_id TEXT NOT NULL REFERENCES thread(id) ON DELETE CASCADE,
  estimate_json TEXT NOT NULL CHECK (length(estimate_json) <= 4000),
  status TEXT NOT NULL CHECK (status IN ('not_started', 'running', 'done', 'error', 'cancelled', 'budget', 'cap')),
  cost_usd REAL CHECK (cost_usd IS NULL OR cost_usd >= 0),
  list_usd REAL CHECK (list_usd IS NULL OR list_usd >= 0),
  seconds REAL CHECK (seconds IS NULL OR seconds >= 0),
  turns INTEGER NOT NULL DEFAULT 0 CHECK (turns >= 0),
  PRIMARY KEY (team_run_id, position)
) STRICT;
INSERT INTO model_team_role_run (team_run_id, position, role_json, thread_id, estimate_json, status, cost_usd, list_usd, seconds, turns)
  SELECT team_run_id, position, role_json, thread_id, estimate_json, CASE status WHEN 'interrupted' THEN 'error' ELSE status END, cost_usd, list_usd, seconds, turns FROM model_team_role_run_keep;
DROP TABLE model_team_role_run_keep;
ALTER TABLE model_team DROP COLUMN asks;
ALTER TABLE model_team DROP COLUMN quick;
ALTER TABLE model_team DROP COLUMN style;
```

### v61 `boards`

```sql v61.up
CREATE TABLE board (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL CHECK (length(name) BETWEEN 1 AND 80),
  name_key TEXT NOT NULL,
  rev INTEGER NOT NULL DEFAULT 0 CHECK (rev >= 0),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  deleted_at TEXT
) STRICT;
CREATE UNIQUE INDEX board_name ON board(name_key) WHERE deleted_at IS NULL;
CREATE TABLE board_tile (
  id TEXT PRIMARY KEY,
  board_id TEXT NOT NULL REFERENCES board(id) ON DELETE CASCADE,
  name TEXT NOT NULL CHECK (length(name) BETWEEN 1 AND 80),
  name_key TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('data', 'numbers', 'diagram', 'note', 'page', 'sheet')),
  content_json TEXT NOT NULL CHECK (json_valid(content_json) AND length(content_json) <= 400000),
  content_rev INTEGER NOT NULL DEFAULT 0 CHECK (content_rev >= 0),
  view_json TEXT NOT NULL CHECK (json_valid(view_json)),
  x INTEGER NOT NULL CHECK (x BETWEEN 0 AND 11),
  y INTEGER NOT NULL CHECK (y BETWEEN 0 AND 2000),
  w INTEGER NOT NULL CHECK (w BETWEEN 3 AND 12),
  h INTEGER NOT NULL CHECK (h BETWEEN 3 AND 30),
  changed_by TEXT NOT NULL CHECK (changed_by IN ('person', 'bot')),
  bot_id TEXT REFERENCES bot(id) ON DELETE SET NULL,
  thread_id TEXT REFERENCES thread(id) ON DELETE SET NULL,
  routine_id TEXT REFERENCES routine(id) ON DELETE SET NULL,
  content_at TEXT NOT NULL,
  created_at TEXT NOT NULL,
  CHECK (x + w <= 12)
) STRICT;
CREATE UNIQUE INDEX board_tile_name ON board_tile(board_id, name_key);
CREATE INDEX board_tile_bot ON board_tile(bot_id) WHERE bot_id IS NOT NULL;
CREATE INDEX board_tile_thread ON board_tile(thread_id) WHERE thread_id IS NOT NULL;
CREATE INDEX board_tile_routine ON board_tile(routine_id) WHERE routine_id IS NOT NULL;
CREATE TABLE board_step (
  seq INTEGER PRIMARY KEY AUTOINCREMENT,
  board_id TEXT NOT NULL REFERENCES board(id) ON DELETE CASCADE,
  actor TEXT NOT NULL CHECK (actor IN ('person', 'bot')),
  label TEXT NOT NULL CHECK (length(label) <= 200),
  patches_json TEXT NOT NULL CHECK (json_valid(patches_json)),
  undone INTEGER NOT NULL DEFAULT 0 CHECK (undone IN (0, 1)),
  at TEXT NOT NULL
) STRICT;
CREATE INDEX board_step_board ON board_step(board_id, seq);
```

```sql v61.down
DROP TABLE board_step;
DROP TABLE board_tile;
DROP TABLE board;
```

### v62 `library-and-sheets`

```sql v62.up
CREATE TABLE library_item (
  seq INTEGER PRIMARY KEY,
  id TEXT NOT NULL UNIQUE,
  kind TEXT NOT NULL CHECK (length(kind) BETWEEN 2 AND 20),
  title TEXT NOT NULL CHECK (length(title) <= 200),
  name TEXT NOT NULL CHECK (length(name) <= 300),
  source TEXT NOT NULL CHECK (source IN ('file', 'board', 'link')),
  ref TEXT NOT NULL CHECK (length(ref) BETWEEN 1 AND 4096),
  bot_id TEXT REFERENCES bot(id) ON DELETE SET NULL,
  thread_id TEXT REFERENCES thread(id) ON DELETE SET NULL,
  bytes INTEGER CHECK (bytes IS NULL OR bytes >= 0),
  words_json TEXT CHECK (words_json IS NULL OR json_valid(words_json)),
  file_hash TEXT CHECK (file_hash IS NULL OR length(file_hash) = 64),
  kept INTEGER NOT NULL DEFAULT 0 CHECK (kept IN (0, 1)),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (source, ref)
) STRICT;
CREATE INDEX library_item_updated ON library_item(updated_at DESC);
CREATE INDEX library_item_bot ON library_item(bot_id) WHERE bot_id IS NOT NULL;
CREATE INDEX library_item_thread ON library_item(thread_id) WHERE thread_id IS NOT NULL;
CREATE VIRTUAL TABLE library_fts USING fts5(title, name, body, tokenize = 'unicode61 remove_diacritics 2');
CREATE TRIGGER library_fts_forget AFTER DELETE ON library_item BEGIN
  DELETE FROM library_fts WHERE rowid = old.seq;
END;
CREATE TABLE library_folder (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL CHECK (length(name) BETWEEN 1 AND 255),
  path TEXT NOT NULL UNIQUE CHECK (length(path) BETWEEN 1 AND 4096),
  added_at TEXT NOT NULL
) STRICT;
CREATE TABLE sheet_draft (
  path_key TEXT PRIMARY KEY,
  path TEXT NOT NULL,
  base_hash TEXT NOT NULL CHECK (length(base_hash) = 64),
  ops_json TEXT NOT NULL CHECK (json_valid(ops_json) AND length(ops_json) <= 2000000),
  updated_at TEXT NOT NULL
) STRICT;
```

```sql v62.down
DROP TABLE sheet_draft;
DROP TABLE library_folder;
DROP TRIGGER library_fts_forget;
DROP TABLE library_fts;
DROP TABLE library_item;
```

### v63 `chat-essentials`

```sql v63.up
ALTER TABLE thread ADD COLUMN pinned_at TEXT;
ALTER TABLE thread ADD COLUMN archived_at TEXT;
ALTER TABLE thread ADD COLUMN deleted_at TEXT;
ALTER TABLE thread ADD COLUMN delete_facts INTEGER NOT NULL DEFAULT 0 CHECK (delete_facts IN (0, 1));
ALTER TABLE thread ADD COLUMN titled_by_person INTEGER NOT NULL DEFAULT 0 CHECK (titled_by_person IN (0, 1));
ALTER TABLE thread ADD COLUMN plan_mode INTEGER NOT NULL DEFAULT 0 CHECK (plan_mode IN (0, 1));
ALTER TABLE thread ADD COLUMN compact_next INTEGER NOT NULL DEFAULT 0 CHECK (compact_next IN (0, 1));
ALTER TABLE thread ADD COLUMN forked_from_thread_id TEXT;
ALTER TABLE thread ADD COLUMN forked_from_message_id TEXT;
CREATE INDEX thread_deleted ON thread(deleted_at) WHERE deleted_at IS NOT NULL;
CREATE INDEX thread_forked ON thread(forked_from_thread_id) WHERE forked_from_thread_id IS NOT NULL;
CREATE TABLE thread_context (
  thread_id TEXT PRIMARY KEY REFERENCES thread(id) ON DELETE CASCADE,
  engine TEXT NOT NULL CHECK (length(engine) BETWEEN 1 AND 64),
  model TEXT,
  used_tokens INTEGER CHECK (used_tokens IS NULL OR used_tokens >= 0),
  window_tokens INTEGER CHECK (window_tokens IS NULL OR window_tokens > 0),
  compacted_at TEXT,
  updated_at TEXT NOT NULL
) STRICT;
CREATE TABLE thread_plan (
  id TEXT PRIMARY KEY,
  thread_id TEXT NOT NULL REFERENCES thread(id) ON DELETE CASCADE,
  run_id TEXT REFERENCES run(id) ON DELETE SET NULL,
  text TEXT NOT NULL CHECK (length(text) BETWEEN 1 AND 31000),
  status TEXT NOT NULL CHECK (status IN ('draft', 'approved', 'dismissed')),
  created_at TEXT NOT NULL,
  decided_at TEXT
) STRICT;
CREATE UNIQUE INDEX thread_plan_draft ON thread_plan(thread_id) WHERE status = 'draft';
CREATE INDEX thread_plan_thread ON thread_plan(thread_id, created_at);
CREATE INDEX thread_plan_run ON thread_plan(run_id) WHERE run_id IS NOT NULL;
CREATE TABLE saved_prompt (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL CHECK (length(name) BETWEEN 1 AND 60),
  text TEXT NOT NULL CHECK (length(text) BETWEEN 1 AND 32000),
  created_at TEXT NOT NULL
) STRICT;
CREATE TRIGGER message_fts_mark AFTER DELETE ON message BEGIN
  UPDATE message_fts_state SET last_rowid = MIN(last_rowid, COALESCE((SELECT MAX(rowid) FROM message), 0)) WHERE id = 1;
END;
```

```sql v63.down
DROP TRIGGER message_fts_mark;
DROP TABLE saved_prompt;
DROP TABLE thread_plan;
DROP TABLE thread_context;
DROP INDEX thread_forked;
DROP INDEX thread_deleted;
ALTER TABLE thread DROP COLUMN forked_from_message_id;
ALTER TABLE thread DROP COLUMN forked_from_thread_id;
ALTER TABLE thread DROP COLUMN compact_next;
ALTER TABLE thread DROP COLUMN plan_mode;
ALTER TABLE thread DROP COLUMN titled_by_person;
ALTER TABLE thread DROP COLUMN delete_facts;
ALTER TABLE thread DROP COLUMN deleted_at;
ALTER TABLE thread DROP COLUMN archived_at;
ALTER TABLE thread DROP COLUMN pinned_at;
```

### v64 `chat-source`

```sql v64.up
CREATE TABLE chat_source (
  thread_id TEXT NOT NULL REFERENCES thread(id) ON DELETE CASCADE,
  n INTEGER NOT NULL CHECK (n >= 1),
  url TEXT NOT NULL CHECK (length(url) BETWEEN 1 AND 2048),
  title TEXT NOT NULL CHECK (length(title) <= 500),
  site TEXT NOT NULL CHECK (length(site) <= 255),
  read_at TEXT NOT NULL,
  PRIMARY KEY (thread_id, n),
  UNIQUE (thread_id, url)
) STRICT;
```

```sql v64.down
DROP TABLE chat_source;
```

One test file for each, `packages/core/test/store/<name>-migration.test.ts`: up on a full v58 database keeps its rows; down gives the v58 `sqlite_master` text; the CHECKs refuse one bad row each. Written in the contract commit.

## 6. Handlers, errors and the engine request

**Handler files** (new, `apps/desktop/main/src/`), each `xHandlers(notYet)` returning `Pick<IpcHandlers, XChannel>` by `Object.fromEntries` over the keys of its request schemas, as `machineHandlers` does when it has no service. `handlers.ts` spreads each beside `teamHandlers(...)`, at both places.

| File | Channels | Owner later |
|---|---|---|
| `god-handlers.ts` (takes `godModeHandlers` out of `handlers.ts`) | `godMode.*`, `settings.addNeverRule` | package 1 |
| `orchestra-handlers.ts` | `orchestraRequestSchemas` | package 2 |
| `board-handlers.ts` | `boardRequestSchemas` (with `viz.save`) | package 3 |
| `sheet-handlers.ts` | `sheetRequestSchemas`, `libraryRequestSchemas` | package 4 |
| `chat-handlers.ts` | `chatEssentialsRequestSchemas` | package 5 |
| `model-handlers.ts` | `modelToolsRequestSchemas` | package 6 |

**Old handlers that must refuse a new field now** (`throw new NotImplementedError(channel)`):

| Handler | When | Lifted by |
|---|---|---|
| `godMode.enable` | `target.kind !== 'pc'` or `minutes > 240` | god Task 8 |
| `settings.setAutoReview` | `allowLow` is true | god Task 5 |
| `job.answer` | `position` is there | god Task 8 |
| `thread.send` | `research` is there | model Task 7 |
| `thread.setModel` | `engine` or `effort` is there | chat Task 6 |
| `thread.fork` | `text` is left out | chat Task 6 |
| `thread.get` | `around` is there | chat Task 4 |
| `approval.listPending` | `family` is there | orchestra Task 3 |
| `room.update` | `pick` is there | orchestra Task 9 |
| `fileView.open` | `libraryId` or `root` is there | sheets Task 8 |

`secretOk` needs no refusal: nothing holds a message back yet. One test, `an old channel never ignores a new field`, walks this table.

**Small fixes the types ask for:** `GodMode.state()` gives `target: { kind: 'pc' }`, `status: 'on'`, `waiting: 0`; `store/rooms.ts` gives `pick: 'lead'` until v60 is read; `job-alerts.ts` gets words for `secret`, `parked`, `god_over`; `yes-rules.ts` answers `allowLow: false`; the schema refuses `minutes: 30` as before.

**Error codes** (`IpcResponseErrorCode` in `ipc-router.ts`, one error class for each group as `BotRuleError`):

| Codes | Class | Meaning |
|---|---|---|
| `NOT_THAT_PLACE`, `NO_PROGRAMS_THERE`, `ENGINE_NEEDS_YOU` | `GodRuleError` | the machine is gone; Windows over SSH; no engine of this chat may work that long alone. A wrong phrase is refused by the schema, so there is no code for it |
| `CHAT_NOT_ALLOWED`, `ENGINE_NOT_CONNECTED`, `PLAN_CONFLICT`, `PLAN_MODE_ON` | `ChatRuleError` | in `chat-essentials.ts` |
| `SECRET_IN_TEXT` | `SecretInTextError` | the error object gains `secrets?: PastedSecretKind[]`, never the words |

A working chat stays `BUSY`; a pick the terms refuse stays `ENGINE_NOT_ALLOWED`; an unknown id stays `NOT_FOUND`.

**Paste guard:** one function, `guardWords(text, secretOk)` in `main/src/paste-gate.ts` (god Task 7). It is called by every channel that carries the person's words to a model: `thread.send`, `thread.fork`, `thread.queue.add`, `.steer`, `.edit`, `job.start`, `job.answer`, `team.run`, `side.ask`, `plan.approve`, `godMode.answer`. `secretOk: true` is set only by the person pressing "Send as it is".

**Engine request** (`packages/core/src/engines/types.ts`), all optional, so no adapter changes in this commit:

```diff
--- a/packages/core/src/engines/types.ts
+++ b/packages/core/src/engines/types.ts
@@ -121,2 +121,25 @@
   readonly onTiming?: (mark: EngineTimingMark) => void;
+  /** The folder this turn works in, on this PC only, for an engine with one fixed folder (Codex, ACP). Absent: the engine's own. */
+  readonly cwd?: string;
+  /** What the engine may touch: 'read' for a plan, 'none' for a side question. Part of the config fingerprint. Absent: as the bot's level says. */
+  readonly access?: EngineAccess;
+  /** Pictures the person attached to this turn. Held in memory only and never logged. */
+  readonly pictures?: readonly EnginePicture[];
+  /** How full the engine's own context is, when it says so. Core-only. */
+  readonly onContext?: (reading: EngineContextReading) => void;
+  /** A piece of a running command's output. Core-only; the caller masks it and stores none of it. */
+  readonly onToolOutput?: (toolCallId: string, chunk: string) => void;
+}
+
+export type EngineAccess = 'read' | 'none';
+export interface EngineContextReading {
+  readonly usedTokens: number;
+  readonly windowTokens: number | null;
+  /** The vendor's tool has just summed the chat up by itself. */
+  readonly compacted?: true;
+}
+export interface EnginePicture {
+  readonly data: Uint8Array;
+  readonly mimeType: 'image/png' | 'image/jpeg' | 'image/webp' | 'image/gif';
+  readonly name: string;
 }
@@ -139,2 +162,4 @@
   readonly engine?: string;
+  /** Same meaning as EngineRunRequest.access. */
+  readonly access?: EngineAccess;
 }
@@ -175,2 +200,7 @@
   engineIdFor?(engine: string | undefined): string;
+  /**
+   * The chat is being deleted: end its idle session and drop the saved resume id. A chat whose
+   * turn still runs is left until that turn ends. Every wrapper passes this on.
+   */
+  forgetThread?(threadId: string): Promise<void>;
 }
```

A wrapper that copies methods one by one (`engine-router.ts`, `worktree-turns.ts`, `machine-engines.ts`, later `team-engine.ts`) passes `forgetThread` on. An engine that cannot honour `access` is never given a turn that has it (`holdsAccess`, chat Task 7).

## 7. The lists and tests this commit updates

- Shared: `channels.ts`, `ipc.ts`, `thread.ts`, `index.ts`; tests `channels.test.ts`, `ipc.test.ts`, `clipboard.test.ts`, `god-mode.test.ts`, `model-team.test.ts`, and new `board-ipc`, `sheets`, `library`, `chat-essentials`, `model-tools`, `team-live` tests (one good and one bad payload for each channel, an extra key refused, each push parser).
- Main: `preload-api.ts` (six `onX`), `run-events.ts` (six senders), `ipc-router.ts`, `handlers.ts`, the six handler files; tests `ipc-router.test.ts`, `preload-api.test.ts` (its title counts the push listeners), `handlers.test.ts`.
- Renderer: `bridge.ts` (`BRIDGE_CHANNELS`, six `onX`, clipboard limit), `mockBridge.ts` (new channels answer `{ ok: false, error: { code: 'NOT_IMPLEMENTED' } }`), `renderer/test/bridge.test.ts`. The renderer has no dependency on `@majarra/shared`, so the request types go in one new file, `renderer/src/featureRequests.ts` (`FeatureBridgeRequests`, which `BridgeRequests` extends), written by hand from section 2. A field with a default is optional there. Responses stay `unknown` and each package reads them in its own `api.ts`.
- `e2e/bridge-contract.ts`: `EXPECTED_CHANNELS` and `EXPECTED_BRIDGE_KEYS` (kept sorted).

`bridge.ts` and `mockBridge.ts` are the only old renderer files touched. Take this commit between two redesign commits, not during one.

**Frozen after this commit:** everything in section 2, `channels.ts`, `ipc.ts`, `schema-v59.ts` to `schema-v64.ts`, `engines/types.ts`, `bridge.ts`, `featureRequests.ts`, `preload-api.ts`, `run-events.ts`, `e2e/bridge-contract.ts`. `mockBridge.ts` keeps one line for each package that hands its channels to `mock/<package>.ts`, which that package owns.

## 8. Mount commit

One builder, after the redesign's Tasks 3 to 5 are committed. It adds every slot below with a placeholder component in the package's own folder, so later no package edits a shell file. An entry is hidden while its package's `ready.ts` says `false` (`export const BOARDS_READY = false as boolean;`); the package turns it on in its last commit.

| Where | What it gains | Component, owner |
|---|---|---|
| `App.tsx`, `screens.ts` | views `boards`, `library`. `library` takes the place of `documents`; `pipeline` goes in orchestra Task 13 | `boards/BoardsScreen` 3, `library/LibraryScreen` 4 |
| `shell/Sidebar.tsx` | Boards and Library, in that order, between Routines and Connected apps. A chat row takes `<ChatRowMenu>`. "Needs you" counts plans that wait and parked steps | 3, 4, 5, 1 |
| `shell/workPanelStore.ts`, `WorkPanel.tsx` | `WorkTab` gains `board`, `team`, `side`. A tab shows only when it has content | `boards/BoardTab` 3, `teams/TeamPanel` 2, `chat/SidePanel` 5 |
| Plan tab, top to bottom | the plan draft, the goal, the God mode report. A goal cannot start while plan mode is on | `chat/PlanCard` 5, `jobs/JobPanel` 1, `godmode/GodReport` 1 |
| Files tab | the open file or sheet, else the folder tree | `sheets/FilesTab` 4 |
| `chat/PlusMenu.tsx` | `[...sheetPlus(ctx), ...teamPlus(ctx), ...promptPlus(ctx), ...researchPlus(ctx)]`, from `<folder>/plus.ts` of 4, 2, 5, 6, where `PlusContext = { threadId, botId, roomId, busy, bridge, openTab, setResearch }` and each returns `PlusEntry[]` | |
| Composer chips | `<TeamChip>` 2, `<ResearchChip>` 6, the Plan button 5, the pasted key notice 1 | |
| `messages/messageTools.ts` | `blocks?: Record<string, (code: string) => ReactNode>` (3 adds `mermaid`), `keep?` 3, `cite?(n)` 6, `actions?(message): ReactNode` (Read aloud 6; Try again and Fork 5), `below?(message): ReactNode` (`SourceList`, `PictureResult` 6; `CompareReply` 2). `Message.tsx` gives out `<MarkdownBlocks text />` for board notes | |
| `ChatView.tsx` | fills `messageTools` from the packages, the `why` mark on a reply 5, `jumpTo` 5, approvals of the family docked at the composer 2 | |
| `settings/SettingsScreen.tsx` | sections Web research, Making pictures, Read aloud 6; Keys, Archived chats 5; Never rules and Past God mode sessions 1 | |
| `palette/appCommands.ts` | Boards and New board 3, Library 4 | |
| `engines/EngineConnect.tsx`, `onboarding/` | `<ToolInstall>` 6 | |
| `godmode/GodModeScreen.tsx` | `<TeamCheck threadId minutes>` from `teams/` 2 | |

**Escape, one order:** an open menu or dialog, then a drag, then the voice that reads aloud, then what Escape does today.
After the mount commit only package 5 edits `ChatView.tsx`, `Message.tsx`, `messageTools.ts`, `Composer.tsx` and `Sidebar.tsx`. `Message.tsx` changes that packages 3 and 6 name in their plans are these slots.

## 9. Who owns which file

| Lane | Files nobody else edits while it works |
|---|---|
| **Store** | `core/src/team/family.ts`, `store/threads.ts`, `store/rooms.ts`, `team/delegate.ts`, `team/handoff.ts`, `machines/machine-store.ts`, `background/background-queue.ts`, `routines/scheduler.ts`, `followups/`, `memory/session-search.ts`, `store/queued-messages.ts` |
| **Engines** | `core/src/engines/**` but not `types.ts`, `orchestrator/orchestrator.ts`, `accounts/account-switch.ts`, `coding/worktree-manager.ts`, `coding/worktree-turns.ts`, `context/context-budgeter.ts` |
| **Policy** | `core/src/policy/**`, `mcp/plan-gate.ts` |
| **Jobs** | `core/src/jobs/**`, `browser/browser-tools.ts` |
| **Main** | `main.ts`, `handlers.ts`, `ipc-router.ts`, `composer.ts`, `build.mjs`, `electron-builder.yml` |
| Package 1 | `policy/command-*.ts`, `god-*.ts` (with the policy lane), `coding/folder-snapshots.ts`, `machines/machine-exec.ts`, `machines/system-record.ts`, `secrets/env-writer.ts`, `secrets/paste-guard.ts`, `renderer/src/godmode/`, `jobs/` |
| Package 2 | `team/model-teams.ts`, `team-runner.ts`, `role-brief.ts`, `team-engine.ts`, `team-check.ts`, `rooms/`, `renderer/src/teams/` |
| Package 3 | `core/src/boards/`, `main/src/boards.ts`, `renderer/src/boards/`, `viz/` |
| Package 4 | `core/src/sheets/`, `library/`, `documents/`, `main/src/sheets.ts`, `sheet-worker.ts`, `library.ts`, `shared/src/documents.ts`, `renderer/src/sheets/`, `library/`, `documents/`, `fileview/` |
| Package 5 | `store/plans.ts`, `thread-context.ts`, `thread-export.ts`, `saved-prompts.ts`, `orchestrator/side-questions.ts`, `plan-note.ts`, `attachments/`, `main/src/chat-delete.ts`, `chat-export.ts`, `renderer/src/chat/`, `messages/`, `palette/`, `keymap/`, `shell/` |
| Package 6 | `core/src/workspace-tools/`, `research/`, `pictures/`, `engines/install-commands.ts`, `machines/leash.ts`, `main/src/workspace-tools.ts`, `research.ts`, `pictures.ts`, `tool-install.ts`, `renderer/src/voice/`, `research/`, `engines/`, the three new settings sections |

**Files several tasks name, and who really edits them:**

- `main.ts`, `handlers.ts`, `main/src/composer.ts`: only the main lane, in Stage 4, whatever a task's file list says. An earlier task delivers a `createX(deps)` in its own file and tests that. Two exceptions, each before anyone else is there: the `godMode.jobEnded` line (orchestra Task 3) and the type renames (orchestra Task 1). The xlsx and csv format switch (sheets Tasks 6 and 10) waits for Stage 4 too, since a file must not open as a sheet before the sheet service is wired.
- `orchestrator.ts`: Store lane in Stage 1 (chat 2 and 6), Engines in Stage 2 (they also make the edits god Task 5 names), then the Chat builder, then orchestra Task 6. Never two at once.
- `attachments/attachment-store.ts`: Engines make the edits of model Task 6 and sheets Task 7 together; chat Task 5 follows in Stage 3.
- `policy/god-mode.ts`, `approval-policy.ts`: only the policy lane. God Task 2 writes the new judge in new files; the switch to it is part of god Task 4.
- `packages/core/src/index.ts`: this commit adds `export * from` lines for new empty barrels (`boards`, `sheets`, `library`, `research`, `pictures`, `workspace-tools`), so a package exports from its own `index.ts`. A lane adds its other exports itself.
- `core/src/engines/fake-engine.ts` scripts: orchestra Task 8, then boards Task 9.

**Shared parts, built once:**

| Part | Built by | Used by |
|---|---|---|
| `ChatFamily` (`topChat`, `parentsOf`, `descendants`, `covers`; kinds `helper`, `role`, `handoff`; 20 steps, loop safe), `inheritMachine`, helpers keep engine and effort, only a top chat's end calls `godMode.jobEnded` | orchestra Task 3 | god, chat delete, spend, approvals |
| `ThreadStore.setChoice(id, { model, engine?, effort?, fallbacks? })` | chat Task 6; orchestra adds `fallbacks` in Task 4 | model picker, team runner, `team.keep` |
| `createPathGuard` | model Task 1 | sheet folders, `attach.find`, pictures, God mode's inside and outside |
| the machine leash (`machines/leash.ts`) | model Task 3 | God mode's `MachineExec` |
| `godMode.unattended(threadId): boolean`, true once a covering session passes 4 hours | god Task 4 | team runner, scheduler of roles |
| `policy/own-tools.ts`: `ownDataTool` and the written-cells list | policy lane, from boards Task 3 and sheets Task 7 | the policy and God mode's judge |
| `EnginePicture` | this commit, `engines/types.ts` | model Tasks 2, 6, 8 |
| `SheetReader { read({ libraryId, sheet?, range? }) }` and `<SheetTile>` | sheets Tasks 7 and 9 | boards |
| `LibraryStore.record` | sheets Task 8 | boards (one item for each board), pictures, exports |

**The order the policy judges in** (one place, `PolicyEngine.review`): plan mode; a Never rule; an input it never saw asks; the floors, where our own data tools have only their address judged; person-only tools; Ask first; private data in a public post; God mode's judge when the chat is covered; then the table for the chat's level. Nothing below can loosen what is above.

## 10. New dependencies

| Package | Where | Licence | Size | Last release | Why not without it |
|---|---|---|---|---|---|
| `temml` 0.14.1 | renderer, loaded on first use | MIT | 169 KB minified, 50 KB gzipped, one 9 KB font; 2.19 MB unpacked | 2026-12-09 | TeX to MathML is a language of its own |
| `@ironcalc/wasm` 0.9.1 | core, in the sheet worker | MIT or Apache-2.0 | 2.33 MB unpacked | 2026-10-21 | several hundred Excel functions; a wrong total is the worst bug a sheet can have |

Both have no dependencies of their own. Exact versions, added in the task that uses them, with their notices. Nothing else is added.

## 11. Build order

**Stage 0. The contract commit.** One builder. Then, side by side:

**Stage 1, core only, six builders**

| Builder | Tasks |
|---|---|
| A Store | orchestra 2 and 3, chat 2, chat 4, the store half of chat 6 |
| B Models | model 1, 2, 3, then 7, 8, 9 (cores only) |
| C God | god 1 (store), 2 (judge, new files only), 3 (snapshots; `MachineExec` after B's leash) |
| D Sheets | sheets 2, 3, 4, 5 |
| E Boards | boards 2, 5 and the tools file of 3 |
| F Mount | the mount commit, as soon as the redesign is committed |

**Stage 2, one builder for each shared file group**

| Builder | Tasks, in order |
|---|---|
| Engines | model 4, chat 7 (engine half), model 6, orchestra 4, chat 3 (`forgetThread`), chat 10 (readings) |
| Policy | god 4, 5, chat 7 (gate), the policy halves of boards 3 and sheets 7 |
| D Sheets | sheets 6, 7, 8, their own files only |
| E Boards | boards 4, `boards.ts` only |

God mode Tasks 1 to 5 are released together, never in part.

**Stage 3**

| Builder | Tasks, in order |
|---|---|
| Jobs | god 6, 7, with the evidence part of sheets 7 |
| Chat | chat 5, 8, 9, the rest of 3 and 10 (now the owner of `orchestrator.ts`) |
| Team | orchestra 1, 5, 7, 9, then 6 once Chat is done with `orchestrator.ts` |

**Stage 4. Main wiring.** One builder: god 8, orchestra 8, model 5 and 10, and the main halves of the rest. Each task before it delivers a `createX(deps)` in its own file, so this is wiring only. The window works with the mock bridge until here.

**Stage 5, renderer, six builders,** after the mount commit, each in its own folders: god 9 to 11, orchestra 10 to 12, boards 6 to 9, sheets 9 to 11, chat 11 to 15, model 11 to 13. A stage 5 task may start before stage 4 ends; its last check needs real main.

**Stage 6. Finish.** Orchestra 13 (the pipeline goes), chat 16, god 12, whole-app e2e, new Windows baselines, the owner's PC list.

If only one thing can go first: Stage 0, then model Tasks 1 to 5. God mode and teams on API keys need them.

## 12. What this container cannot prove

- That the diffs apply after the redesign's own commits. They were applied to today's tree, which is still being edited.
- The migrations on a real profile of the owner. Copy `majarra.db` first and open the copy with the new build.
- Anything in Electron: the preload, the sandboxed bridge and the pushes. `e2e` on Linux under xvfb and Windows CI cover them.
- Each plan lists its own.
