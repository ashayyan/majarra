import { z } from 'zod';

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
    z.strictObject({ scope: z.literal('user'), text: factText }),
    z.strictObject({ scope: z.literal('bot'), botId, text: factText }),
  ]),
  // Edit = supersede: a new fact replaces the current one; the old one is kept, hidden.
  'memory.update': z.strictObject({ id: factId, text: factText }),
  // Privacy: delete the fact and its earlier versions, search index included.
  'memory.forget': z.strictObject({ id: factId }),
} as const;

export const memoryFactSchema = z.strictObject({
  id: factId,
  scope: z.enum(['user', 'bot']),
  botId: botId.nullable(),
  text: z.string().min(1).max(MEMORY_TEXT_MAX),
  source: z.enum(['user', 'extracted']),
  runId: z.string().min(1).max(MAX_ID).nullable(),
  createdAt: z.string().max(64),
  supersededBy: factId.nullable(),
});

export const memoryResponseSchemas = {
  'memory.list': z.strictObject({ facts: z.array(memoryFactSchema).max(MEMORY_LIST_MAX) }),
  'memory.add': z.strictObject({ fact: memoryFactSchema }),
  'memory.update': z.strictObject({ fact: memoryFactSchema }),
  'memory.forget': z.strictObject({ forgotten: z.boolean() }),
} as const;

export type MemoryChannel = keyof typeof memoryRequestSchemas;

export const MEMORY_CHANNELS: readonly MemoryChannel[] = Object.freeze(
  Object.keys(memoryRequestSchemas) as MemoryChannel[],
);

export type MemoryFactView = z.output<typeof memoryFactSchema>;
export type MemoryListResponse = z.output<(typeof memoryResponseSchemas)['memory.list']>;
export type MemoryAddResponse = z.output<(typeof memoryResponseSchemas)['memory.add']>;
export type MemoryUpdateResponse = z.output<(typeof memoryResponseSchemas)['memory.update']>;
export type MemoryForgetResponse = z.output<(typeof memoryResponseSchemas)['memory.forget']>;
