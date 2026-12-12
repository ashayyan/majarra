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

const botId = z.string().min(1).max(SKILL_BOT_ID_MAX).nullable();
const name = z.string().regex(SKILL_NAME_PATTERN);

export const skillsRequestSchemas = {
  // A bot's skills (its own and shared), or only shared with botId null.
  'skills.list': z.strictObject({ botId }),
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
} as const;

export interface SkillSummary {
  name: string;
  description: string;
  origin: SkillOriginKind;
  version: number;
  uses: number;
  lastUsed: string | null;
  /** null for a shared skill. */
  botId: string | null;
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
