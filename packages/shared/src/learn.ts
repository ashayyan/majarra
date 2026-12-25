import { z } from 'zod';
import { secretOk } from './paste.js';

/**
 * P8-B2: the learning loop. After a run, the cheap model may propose memories and a skill. Each
 * proposal waits for the person to keep, edit or discard it; nothing is learned without that.
 * A chat that read outside content is never reviewed.
 */

/** Longest fact or skill description the person may keep. Matches the memory store. */
export const LEARN_TEXT_MAX = 500;
/** Longest skill steps shown with a proposal. Matches the skill store. */
export const LEARN_STEPS_MAX = 20_000;

export const LEARN_PROPOSAL_KINDS = ['memory', 'skill'] as const;
/** P8-B1: what a memory proposal does. */
export const LEARN_PROPOSAL_ACTIONS = ['add', 'replace', 'archive'] as const;
export type LearnProposalKindView = (typeof LEARN_PROPOSAL_KINDS)[number];

/**
 * Why keeping a proposal did not work: gone (kept, discarded or deleted), text, a skill problem,
 * or replay (P8-B3: the skill's steps no longer fit its bot's tools, so it was dropped).
 */
export const LEARN_KEEP_PROBLEMS = ['gone', 'text', 'name', 'description', 'steps', 'too_long', 'secret', 'too_many', 'bot', 'replay'] as const;
export type LearnKeepProblem = (typeof LEARN_KEEP_PROBLEMS)[number];

const id = z.string().min(1).max(100);

export const learnProposalSchema = z.strictObject({
  id,
  kind: z.enum(LEARN_PROPOSAL_KINDS),
  /** A memory about the person ('user') or a bot's way of working ('bot'); null for a skill. */
  scope: z.enum(['user', 'bot']).nullable(),
  /** The bot it is for, by name; null for the person or a shared skill. */
  botName: z.string().max(200).nullable(),
  /** The fact, or the skill's description. */
  text: z.string().min(1).max(LEARN_TEXT_MAX),
  skillName: z.string().max(64).nullable(),
  skillSteps: z.string().max(LEARN_STEPS_MAX).nullable(),
  /** Keeping it would replace a skill of the same name (the old version is kept beside it). */
  updatesSkill: z.boolean(),
  threadId: id,
  createdAt: z.string().max(40),
  /** P8-B1: add a fact, replace one (`before` is its text now), or move one out of the always-read memory. */
  action: z.enum(LEARN_PROPOSAL_ACTIONS),
  before: z.string().max(LEARN_TEXT_MAX).nullable(),
  /** Suggested in a chat that read outside content; the kept fact keeps the mark. */
  outside: z.boolean(),
});
export type LearnProposalView = z.output<typeof learnProposalSchema>;

export const learnStateSchema = z.strictObject({
  /** The person's switch: review runs after each run. On by default. */
  review: z.boolean(),
  proposals: z.array(learnProposalSchema).max(100),
});
export type LearnState = z.output<typeof learnStateSchema>;

export const learnSettingsSchema = z.strictObject({ review: z.boolean() });
export type LearnSettings = z.output<typeof learnSettingsSchema>;
export const DEFAULT_LEARN_SETTINGS: LearnSettings = Object.freeze({ review: true });

export const learnRequestSchemas = {
  'learn.list': z.strictObject({}),
  // Keep a proposal, optionally in the person's own words.
  'learn.keep': z.strictObject({ id, text: z.string().min(1).max(LEARN_TEXT_MAX).optional(), secretOk }),
  'learn.discard': z.strictObject({ id }),
  'learn.setReview': learnSettingsSchema,
} as const;

export const learnResponseSchemas = {
  'learn.list': learnStateSchema,
  'learn.keep': z.strictObject({ kept: z.boolean(), problem: z.enum(LEARN_KEEP_PROBLEMS).nullable() }),
  'learn.discard': z.strictObject({ discarded: z.boolean() }),
  'learn.setReview': learnStateSchema,
} as const;

export type LearnChannel = keyof typeof learnRequestSchemas;
export const LEARN_CHANNELS: readonly LearnChannel[] = Object.freeze(Object.keys(learnRequestSchemas) as LearnChannel[]);

export type LearnKeepResponse = z.output<(typeof learnResponseSchemas)['learn.keep']>;
export type LearnDiscardResponse = z.output<(typeof learnResponseSchemas)['learn.discard']>;
