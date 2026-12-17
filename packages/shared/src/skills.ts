/**
 * Skills (P8-B3, P12-S3). The person writes a skill's steps, or writes instructions that Majarra
 * drafts into a skill; it is kept only when they save it. Each skill is shared by every bot or
 * belongs to one. A bot sees only names and descriptions until it loads one.
 */
import { z } from 'zod';

export const SKILL_NAME_PATTERN = /^[a-z0-9]([a-z0-9-]{0,62}[a-z0-9])?$/;
export const SKILL_DESCRIPTION_LIMIT = 1024;
export const SKILL_BODY_LIMIT = 20_000;
export const SKILL_BOT_ID_MAX = 80;
export const SKILL_ORIGINS = ['user', 'learned', 'imported'] as const;
export type SkillOriginKind = (typeof SKILL_ORIGINS)[number];
/** Why a save was refused; the renderer words each one. */
export const SKILL_SAVE_PROBLEMS = ['name', 'description', 'steps', 'too_long', 'secret', 'too_many', 'bot'] as const;
export type SkillSaveProblem = (typeof SKILL_SAVE_PROBLEMS)[number];

/** P8-B7: most skills one Claude Code import offers. Mirrors CLAUDE_IMPORT_SKILLS_MAX in core. */
export const SKILL_IMPORT_MAX = 100;
/** P8-B7: most CLAUDE.md facts one import offers. Mirrors MEMORY_IMPORT_MAX in core. */
export const SKILL_IMPORT_FACTS_MAX = 300;

const botId = z.string().min(1).max(SKILL_BOT_ID_MAX).nullable();
const name = z.string().regex(SKILL_NAME_PATTERN);

export const skillsRequestSchemas = {
  // A bot's skills (its own and shared), or only shared with botId null. With archived, the ones
  // in the archive instead (P8-B4): that bot's own, or shared ones with botId null.
  'skills.list': z.strictObject({ botId, archived: z.boolean().optional() }),
  // One skill with its steps, for editing.
  'skills.get': z.strictObject({ name, botId }),
  // P12-S3: a draft from written instructions. Nothing is kept.
  'skills.draft': z.strictObject({
    instructions: z.string().min(1).max(SKILL_BODY_LIMIT),
    title: z.string().max(200).optional(),
  }),
  // Keep a skill the person wrote or approved; an existing name moves up a version.
  'skills.save': z.strictObject({
    name,
    description: z.string().min(1).max(SKILL_DESCRIPTION_LIMIT),
    body: z.string().min(1).max(SKILL_BODY_LIMIT),
    botId,
  }),
  'skills.remove': z.strictObject({ name, botId }),
  // P8-B4, the curator: skills unused for 30 days, suggested for the archive. Nothing moves until
  // the person keeps a suggestion (skills.archive) or says not now (skills.keepActive).
  'skills.curator': z.strictObject({}),
  'skills.archive': z.strictObject({ name, botId }),
  'skills.unarchive': z.strictObject({ name, botId }),
  'skills.keepActive': z.strictObject({ name, botId }),
  // S4: go back one version; the version undone is kept on disk.
  'skills.undo': z.strictObject({ name, botId }),
  // P8-B7: main opens its own folder dialog and reads a Claude Code folder (skills and CLAUDE.md)
  // for this bot (null: shared skills and the person's memory). The answer is a preview only.
  'skills.importPick': z.strictObject({ botId }),
  // The person's yes: these skills (by name) and CLAUDE.md facts (by place) from that preview.
  'skills.importApply': z.strictObject({
    previewId: z.uuid(),
    skills: z.array(name).max(SKILL_IMPORT_MAX),
    facts: z.array(z.int().min(0).max(SKILL_IMPORT_FACTS_MAX - 1)).max(SKILL_IMPORT_FACTS_MAX),
    botId,
  }),
  // Skills pop-up, Install tab: main opens its own dialog for one SKILL.md file or a folder (a skill's
  // own folder, or one holding skill folders). The answer is a preview with each skill in full;
  // nothing is kept until the person's yes, which goes through skills.importApply with no facts.
  'skills.installPick': z.strictObject({ botId, from: z.enum(['file', 'folder']) }),
} as const;

/** P8-B4: unused 14 days is stale, 30 days is due for the archive. */
export const SKILL_IDLE_STATES = ['active', 'stale', 'due'] as const;
export type SkillIdleState = (typeof SKILL_IDLE_STATES)[number];

export interface SkillSummary {
  name: string;
  description: string;
  origin: SkillOriginKind;
  version: number;
  uses: number;
  lastUsed: string | null;
  /** null for a shared skill. */
  botId: string | null;
  /** How long it went unused (P8-B4). */
  idle: SkillIdleState;
}
export interface SkillDetail extends SkillSummary {
  body: string;
}
export interface SkillsListResponse {
  skills: SkillSummary[];
}
export interface SkillGetResponse {
  skill: SkillDetail | null;
}
export interface SkillDraftResponse {
  draft: { name: string; description: string; body: string } | null;
}
/** The kept skill, or why it was not kept. */
export type SkillSaveResponse = { skill: SkillSummary; problem: null } | { skill: null; problem: SkillSaveProblem };
export interface SkillRemoveResponse {
  removed: boolean;
}
export interface SkillCuratorResponse {
  suggestions: SkillSummary[];
}
export interface SkillArchiveResponse {
  archived: boolean;
}
export interface SkillUnarchiveResponse {
  /** False when it is not archived, or a live skill has its name. */
  restored: boolean;
}
export interface SkillKeepActiveResponse {
  kept: boolean;
}
/** The skill as it is after going back, or null when there was nothing to go back to. */
export interface SkillUndoResponse {
  skill: SkillSummary | null;
}
/** P8-B7: one skill found in a Claude Code folder, before anything is kept. */
export interface SkillImportCandidate {
  name: string;
  description: string;
  /** Why it cannot be kept, or null. */
  problem: SkillSaveProblem | null;
  /** A skill of this name is already there: it is never overwritten. */
  taken: boolean;
  /** Frontmatter keys dropped, such as allowed-tools (S1). */
  dropped: number;
  /** Other files in its folder, which are not brought in. */
  files: number;
}
export interface SkillImportPreview {
  id: string;
  skills: SkillImportCandidate[];
  moreSkills: number;
  /** Candidate facts from CLAUDE.md. */
  facts: string[];
  /** CLAUDE.md lines left out because they read like instructions to an assistant. */
  instructions: number;
  tooLong: number;
  more: number;
}
/** null when the person closed the dialog. */
export interface SkillImportPickResponse {
  preview: SkillImportPreview | null;
}
export interface SkillImportApplyResponse {
  skills: number;
  facts: number;
  /** Ticked skills that could not be kept (taken meanwhile, too many, or refused). */
  refused: number;
}
/** Skills pop-up: one skill read from a picked SKILL.md or folder, shown in full before it is kept. */
export interface SkillInstallCandidate extends SkillImportCandidate {
  /** Its steps as read; empty when it is refused (a secret is never sent to the screen). */
  body: string;
}
export interface SkillInstallPreview {
  id: string;
  skills: SkillInstallCandidate[];
  moreSkills: number;
}
/** null when the person closed the dialog. */
export interface SkillInstallPickResponse {
  preview: SkillInstallPreview | null;
}
