import { z } from 'zod';

/**
 * Goal mode (P11-B1, P11-B2): the checklist a bot plans for a goal, the evidence that proves each
 * item done, and why a job waits on the person. Core's job runner checks every block a bot sends
 * with these schemas; the job IPC (P11-F1) will reuse them.
 */

export const JOB_GOAL_MAX = 4000;
export const JOB_ITEMS_MAX = 20;
export const JOB_ITEM_TITLE_MAX = 300;
export const BLOCK_QUESTION_MAX = 500;
export const BLOCK_PREPARED_MAX = 2000;
/** Names of checks the app registers (`tests`, `build`…), never a command line. */
export const CHECK_NAME = /^[a-z][a-z0-9-]{0,39}$/;

export const evidenceSchema = z.discriminatedUnion('kind', [
  /** A file in the workspace exists and is not empty. */
  z.strictObject({ kind: z.literal('file'), path: z.string().min(1).max(500) }),
  /** The page answers with a 2xx or 3xx status. */
  z.strictObject({
    kind: z.literal('url'),
    url: z
      .string()
      .max(2000)
      .refine((u) => /^https?:\/\//i.test(u) && URL.canParse(u), 'http(s) URL'),
  }),
  /** A check the app registered by name passes. */
  z.strictObject({ kind: z.literal('check'), name: z.string().regex(CHECK_NAME) }),
]);
export type Evidence = z.infer<typeof evidenceSchema>;

export const planSchema = z
  .array(z.strictObject({ title: z.string().trim().min(1).max(JOB_ITEM_TITLE_MAX), evidence: evidenceSchema }))
  .min(1)
  .max(JOB_ITEMS_MAX);
export type JobPlan = z.infer<typeof planSchema>;

/** Why a job waits on the person (P11-B2). `cap` and `stuck` are the runner's own. */
export const BLOCK_KINDS = ['login', 'payment', 'captcha', 'decision', 'cap', 'stuck'] as const;
export type BlockKind = (typeof BLOCK_KINDS)[number];

/** What the bot may say it is blocked on: everything but the runner's own kinds. */
export const botBlockSchema = z.strictObject({
  kind: z.enum(['login', 'payment', 'captcha', 'decision']),
  question: z.string().trim().min(1).max(BLOCK_QUESTION_MAX),
  /** The work already done for the person: a draft, a filled form described, a chosen option. */
  prepared: z.string().max(BLOCK_PREPARED_MAX).optional(),
});
export type BotBlock = z.infer<typeof botBlockSchema>;

export const jobBlockSchema = z.strictObject({
  kind: z.enum(BLOCK_KINDS),
  question: z.string().min(1).max(BLOCK_QUESTION_MAX),
  prepared: z.string().max(BLOCK_PREPARED_MAX).optional(),
  /** The item it stopped at, when there is one. */
  position: z.number().int().min(0).optional(),
});
export type JobBlock = z.infer<typeof jobBlockSchema>;

