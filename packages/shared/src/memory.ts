import { z } from 'zod';
import { SKILL_BODY_LIMIT, SKILL_DESCRIPTION_LIMIT, SKILL_NAME_PATTERN, SKILL_SAVE_PROBLEMS } from './skills.js';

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

/** P8-B7: most skills one Claude Code import shows. Mirrors CLAUDE_CODE_SKILLS_MAX in core. */
export const CLAUDE_CODE_SKILLS_MAX = 50;

const MAX_ID = 128;
const botId = z.string().min(1).max(MAX_ID);
const factId = z.uuid();
const factText = z.string().trim().min(1).max(MEMORY_TEXT_MAX);
const includeSuperseded = z.boolean().optional();
const factPicks = z.array(z.int().min(0).max(MEMORY_IMPORT_MAX - 1)).max(MEMORY_IMPORT_MAX);
const skillPicks = z.array(z.int().min(0).max(CLAUDE_CODE_SKILLS_MAX - 1)).max(CLAUDE_CODE_SKILLS_MAX);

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
  // P12-M2: main opens its own file dialog and reads the export; the renderer never sends a path or
  // a file. The answer is a preview: nothing is kept yet.
  'memory.importPick': z.strictObject({}),
  // The person's yes: these candidates (by place in the preview) become facts in one scope.
  'memory.importApply': z.discriminatedUnion('scope', [
    z.strictObject({ previewId: z.uuid(), picks: z.array(z.int().min(0).max(MEMORY_IMPORT_MAX - 1)).min(1).max(MEMORY_IMPORT_MAX), scope: z.literal('user') }),
    z.strictObject({ previewId: z.uuid(), picks: z.array(z.int().min(0).max(MEMORY_IMPORT_MAX - 1)).min(1).max(MEMORY_IMPORT_MAX), scope: z.literal('bot'), botId }),
  ]),
  // P8-B7: main opens its own folder dialog and reads only Claude Code's documented places in the
  // folder the person picked. Nothing is kept yet.
  'memory.claudeCodePick': z.strictObject({}),
  // The person's yes: these facts and skills (by place in the preview) are kept in one scope; a
  // skill goes to that bot, or is shared with the user scope.
  'memory.claudeCodeApply': z
    .discriminatedUnion('scope', [
      z.strictObject({ previewId: z.uuid(), facts: factPicks, skills: skillPicks, scope: z.literal('user') }),
      z.strictObject({ previewId: z.uuid(), facts: factPicks, skills: skillPicks, scope: z.literal('bot'), botId }),
    ])
    .refine((v) => v.facts.length + v.skills.length > 0),
} as const;

/** P8-B7: one skill found in a Claude Code folder, as the person will see it. */
export const claudeCodeSkillSchema = z.strictObject({
  name: z.string().regex(SKILL_NAME_PATTERN),
  description: z.string().max(SKILL_DESCRIPTION_LIMIT),
  body: z.string().max(SKILL_BODY_LIMIT),
  /** Frontmatter keys dropped (S1): `allowed-tools`, `model`, `hooks` and the like. */
  dropped: z.array(z.string().min(1).max(64)).max(50),
  /** Files beside its SKILL.md that were not brought over. */
  otherFiles: z.int().min(0),
  /** Why it may not be kept, or null. */
  problem: z.enum(SKILL_SAVE_PROBLEMS).nullable(),
});

/** P8-B7: what a Claude Code folder held, before anything is kept. */
export const claudeCodePreviewSchema = z.strictObject({
  id: z.uuid(),
  /** The picked folder's own name, never its path. */
  folder: z.string().max(255),
  /** The files read, relative to that folder. */
  files: z.array(z.string().min(1).max(300)).max(CLAUDE_CODE_SKILLS_MAX + 10),
  facts: z.array(z.string().min(1).max(MEMORY_TEXT_MAX)).max(MEMORY_IMPORT_MAX),
  instructions: z.int().min(0),
  tooLong: z.int().min(0),
  more: z.int().min(0),
  /** `@path` imports in a CLAUDE.md that were not followed. */
  links: z.int().min(0),
  skills: z.array(claudeCodeSkillSchema).max(CLAUDE_CODE_SKILLS_MAX),
  skipped: z.int().min(0),
  moreSkills: z.int().min(0),
});

/** P12-M2: what an export held, before anything is kept. */
export const memoryImportPreviewSchema = z.strictObject({
  id: z.uuid(),
  origin: z.enum(MEMORY_IMPORT_ORIGINS),
  items: z.array(z.string().min(1).max(MEMORY_TEXT_MAX)).max(MEMORY_IMPORT_MAX),
  /** Lines left out because they read like instructions to an assistant. */
  instructions: z.int().min(0),
  tooLong: z.int().min(0),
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
});

export const memoryResponseSchemas = {
  'memory.list': z.strictObject({ facts: z.array(memoryFactSchema).max(MEMORY_LIST_MAX) }),
  'memory.add': z.strictObject({ fact: memoryFactSchema }),
  'memory.update': z.strictObject({ fact: memoryFactSchema }),
  'memory.forget': z.strictObject({ forgotten: z.boolean() }),
  // null when the person closed the dialog.
  'memory.importPick': z.strictObject({ preview: memoryImportPreviewSchema.nullable() }),
  'memory.importApply': z.strictObject({ added: z.int().min(0).max(MEMORY_IMPORT_MAX) }),
  // null when the person closed the dialog.
  'memory.claudeCodePick': z.strictObject({ preview: claudeCodePreviewSchema.nullable() }),
  // How many were kept; a skill the store refused is named with why.
  'memory.claudeCodeApply': z.strictObject({
    facts: z.int().min(0).max(MEMORY_IMPORT_MAX),
    skills: z.int().min(0).max(CLAUDE_CODE_SKILLS_MAX),
    refused: z.array(z.strictObject({ name: z.string().regex(SKILL_NAME_PATTERN), problem: z.enum(SKILL_SAVE_PROBLEMS) })).max(CLAUDE_CODE_SKILLS_MAX),
  }),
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
export type MemoryImportPreview = z.output<typeof memoryImportPreviewSchema>;
export type MemoryImportOrigin = (typeof MEMORY_IMPORT_ORIGINS)[number];
export type MemoryImportPickResponse = z.output<(typeof memoryResponseSchemas)['memory.importPick']>;
export type MemoryImportApplyResponse = z.output<(typeof memoryResponseSchemas)['memory.importApply']>;
export type ClaudeCodePreview = z.output<typeof claudeCodePreviewSchema>;
export type ClaudeCodeSkillPreview = z.output<typeof claudeCodeSkillSchema>;
export type ClaudeCodePickResponse = z.output<(typeof memoryResponseSchemas)['memory.claudeCodePick']>;
export type ClaudeCodeApplyResponse = z.output<(typeof memoryResponseSchemas)['memory.claudeCodeApply']>;
