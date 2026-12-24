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
