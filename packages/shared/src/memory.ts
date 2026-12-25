import { z } from 'zod';
import { secretOk } from './paste.js';

/**
 * Memory IPC (P2-B3). A fact is scoped to the user (every bot sees it) or to one bot. The
 * renderer lists, adds, edits (an edit supersedes: the old text stays for audit, hidden by
 * default) and forgets (a hard delete, earlier versions included). Only the UI adds facts here,
 * so a request can never claim a fact was extracted from a run.
 */

/** Longest fact, in characters. Mirrors MEMORY_TEXT_MAX in core. */
export const MEMORY_TEXT_MAX = 500;
/** Most facts memory.list answers with. */
export const MEMORY_LIST_MAX = 1000;
/** P12-M2: most candidates one import shows. Mirrors MEMORY_IMPORT_MAX in core. */
export const MEMORY_IMPORT_MAX = 300;
/** Where an import came from. */
export const MEMORY_IMPORT_ORIGINS = ['chatgpt', 'gemini', 'file'] as const;

const MAX_ID = 128;
const botId = z.string().min(1).max(MAX_ID);
const factId = z.uuid();
const factText = z.string().trim().min(1).max(MEMORY_TEXT_MAX);
const includeSuperseded = z.boolean().optional();

export const memoryRequestSchemas = {
  // One scope's facts, newest first. includeSuperseded adds the edited-away versions (audit).
  'memory.list': z.discriminatedUnion('scope', [
    z.strictObject({ scope: z.literal('user'), includeSuperseded }),
    z.strictObject({ scope: z.literal('bot'), botId, includeSuperseded }),
  ]),
  // A fact the person typed.
  'memory.add': z.discriminatedUnion('scope', [
    z.strictObject({ scope: z.literal('user'), text: factText, secretOk }),
    z.strictObject({ scope: z.literal('bot'), botId, text: factText, secretOk }),
  ]),
  // Edit = supersede: a new fact replaces the current one; the old one is kept, hidden.
  'memory.update': z.strictObject({ id: factId, text: factText, secretOk }),
  // P8-B1: always read (pinned) or kept in the searchable archive.
  'memory.pin': z.strictObject({ id: factId, pinned: z.boolean() }),
  // Privacy: delete the fact and its earlier versions, search index included.
  'memory.forget': z.strictObject({ id: factId }),
  // P12-M2: main opens its own file dialog and reads the export; the renderer never sends a path or
  // a file. The answer is a preview: nothing is kept yet.
  'memory.importPick': z.strictObject({}),
  // The person's yes: these candidates (by place in the preview) become facts in one scope.
  'memory.importApply': z.discriminatedUnion('scope', [
    z.strictObject({ previewId: z.uuid(), picks: z.array(z.int().min(0).max(MEMORY_IMPORT_MAX - 1)).min(1).max(MEMORY_IMPORT_MAX), scope: z.literal('user') }),
    z.strictObject({ previewId: z.uuid(), picks: z.array(z.int().min(0).max(MEMORY_IMPORT_MAX - 1)).min(1).max(MEMORY_IMPORT_MAX), scope: z.literal('bot'), botId }),
  ]),
} as const;

/** P12-M2: what an export held, before anything is kept. */
export const memoryImportPreviewSchema = z.strictObject({
  id: z.uuid(),
  origin: z.enum(MEMORY_IMPORT_ORIGINS),
  items: z.array(z.string().min(1).max(MEMORY_TEXT_MAX)).max(MEMORY_IMPORT_MAX),
  /** Lines left out because they read like instructions to an assistant. */
  instructions: z.int().min(0),
  tooLong: z.int().min(0),
  /** Lines left out because they hold a key, token, card or bank number. */
  secrets: z.int().min(0),
  more: z.int().min(0),
  /** The file was over the size limit and was not read. */
  tooLarge: z.literal(true).optional(),
});

export const memoryFactSchema = z.strictObject({
  id: factId,
  scope: z.enum(['user', 'bot']),
  botId: botId.nullable(),
  text: z.string().min(1).max(MEMORY_TEXT_MAX),
  source: z.enum(['user', 'extracted']),
  runId: z.string().min(1).max(MAX_ID).nullable(),
  createdAt: z.string().max(64),
  supersededBy: factId.nullable(),
  /** P8-B1: always read (the profile, or the bot's notes); false: in the searchable archive. */
  pinned: z.boolean(),
  /** P8-B1: kept from a chat that read outside content. */
  outside: z.boolean(),
});

/** P8-B1: how full a scope's always-read memory is, in characters. */
export const memoryPinnedUsageSchema = z.strictObject({ used: z.int().min(0), max: z.int().min(1) });

export const memoryResponseSchemas = {
  'memory.list': z.strictObject({ facts: z.array(memoryFactSchema).max(MEMORY_LIST_MAX), pinned: memoryPinnedUsageSchema }),
  'memory.add': z.strictObject({ fact: memoryFactSchema }),
  'memory.update': z.strictObject({ fact: memoryFactSchema }),
  // full: pinning it would pass the cap, so nothing changed (fact is null then).
  'memory.pin': z.strictObject({ fact: memoryFactSchema.nullable(), full: z.boolean() }),
  'memory.forget': z.strictObject({ forgotten: z.boolean() }),
  // null when the person closed the dialog.
  'memory.importPick': z.strictObject({ preview: memoryImportPreviewSchema.nullable() }),
  'memory.importApply': z.strictObject({ added: z.int().min(0).max(MEMORY_IMPORT_MAX) }),
} as const;

export type MemoryChannel = keyof typeof memoryRequestSchemas;

export const MEMORY_CHANNELS: readonly MemoryChannel[] = Object.freeze(
  Object.keys(memoryRequestSchemas) as MemoryChannel[],
);

export type MemoryFactView = z.output<typeof memoryFactSchema>;
export type MemoryListResponse = z.output<(typeof memoryResponseSchemas)['memory.list']>;
export type MemoryAddResponse = z.output<(typeof memoryResponseSchemas)['memory.add']>;
export type MemoryUpdateResponse = z.output<(typeof memoryResponseSchemas)['memory.update']>;
export type MemoryPinResponse = z.output<(typeof memoryResponseSchemas)['memory.pin']>;
export type MemoryPinnedUsage = z.output<typeof memoryPinnedUsageSchema>;
export type MemoryForgetResponse = z.output<(typeof memoryResponseSchemas)['memory.forget']>;
export type MemoryImportPreview = z.output<typeof memoryImportPreviewSchema>;
export type MemoryImportOrigin = (typeof MEMORY_IMPORT_ORIGINS)[number];
export type MemoryImportPickResponse = z.output<(typeof memoryResponseSchemas)['memory.importPick']>;
export type MemoryImportApplyResponse = z.output<(typeof memoryResponseSchemas)['memory.importApply']>;
