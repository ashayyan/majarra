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
