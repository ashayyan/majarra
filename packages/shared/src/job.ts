import { z } from 'zod';
import { secretOk } from './paste.js';

/**
 * Goal mode (P11-B1, P11-B2): the checklist a bot plans for a goal, the evidence that proves each
 * item done, and why a job waits on the person. Core's job runner checks every block a bot sends
 * with these schemas; the job IPC (P11-F1) will reuse them.
 */

export const JOB_GOAL_MAX = 4000;
/** Agents (2026-12-19): steps in one plan, tasks and their subtasks together. */
export const JOB_ITEMS_MAX = 60;
/** Agents (2026-12-19): how deep a plan's tree goes: a task, its subtasks, and theirs. */
export const JOB_TREE_DEPTH_MAX = 3;
/** Agents (2026-12-19): who a step is planned for: the chat's bot itself, or helpers it starts. */
export const JOB_ITEM_BY = ['self', 'helpers'] as const;
export const JOB_ITEM_TITLE_MAX = 300;
export const BLOCK_QUESTION_MAX = 500;
export const BLOCK_PREPARED_MAX = 2000;
/** Longest name or web address of who a purchase is paid to. */
export const JOB_SELLER_MAX = 100;
/** Names of checks the app registers (`tests`, `build`…), never a command line. */
export const CHECK_NAME = /^[a-z][a-z0-9-]{0,39}$/;
/** Longest text a site check looks for on the page. */
export const SITE_CONTAINS_MAX = 200;
/**
 * P11-B8: an app a step needs, as a short lower-case name (`figma`, `vercel`, `google-calendar`).
 * The runner compares it with the connected apps' names put the same way (`appKey`).
 */
export const APP_KEY = /^[a-z0-9][a-z0-9-]{0,39}$/;
/** Most apps one step may name. */
export const STEP_APPS_MAX = 8;
/** Most apps one `connect` question names. */
export const CONNECT_APPS_MAX = 20;
/** P12-B11: most questions a bot may ask before it plans a job, and the longest one. */
export const CLARIFY_QUESTIONS_MAX = 3;
export const CLARIFY_QUESTION_MAX = 200;

/** A connected app's name put the way steps name apps: lower case, words joined by `-`. */
export function appKey(name: string): string {
  return name
    .normalize('NFKD')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40)
    .replace(/-+$/, '');
}

/** P12-D1: the longest a step may wait for mail or a queue item, in hours (a week). */
export const WAIT_HOURS_MAX = 168;
/** P12-D1: how long a step waits when its evidence names no time. */
export const WAIT_HOURS_DEFAULT = 24;
/** P12-D1: the longest sender or subject text a mail wait looks for. */
export const MAIL_MATCH_MAX = 200;

const waitHours = z.number().int().min(1).max(WAIT_HOURS_MAX).optional();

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
  /**
   * P11-B6: a deployed site is live: its public https address answers 200, and its page shows
   * `contains` when given (text from what was built, so a parked or old page does not count).
   */
  z.strictObject({
    kind: z.literal('site'),
    url: z
      .string()
      .max(2000)
      .refine((u) => /^https:\/\//i.test(u) && URL.canParse(u), 'https URL'),
    contains: z.string().trim().min(1).max(SITE_CONTAINS_MAX).optional(),
  }),
  /**
   * P12-D1: mail arrives in the person's connected mail after the step started waiting: from a
   * sender (an address, or a domain after @) and/or with text in its subject. At least one of the
   * two. The step waits up to `hours`, then asks the person.
   */
  z
    .strictObject({
      kind: z.literal('mail'),
      from: z.string().trim().min(1).max(MAIL_MATCH_MAX).optional(),
      subject: z.string().trim().min(1).max(MAIL_MATCH_MAX).optional(),
      hours: waitHours,
    })
    .refine((e) => e.from !== undefined || e.subject !== undefined, 'a sender or a subject'),
  /**
   * P12-D1: an item arrives on one of the app's named queues (a webhook a local tool posts to)
   * after the step started waiting. The step waits up to `hours`, then asks the person.
   */
  z.strictObject({ kind: z.literal('queue'), queue: z.string().regex(CHECK_NAME), hours: waitHours }),
  /**
   * P12-O1: a Word, PowerPoint, PDF or Excel file in the workspace that opens as one (its parts are
   * all there), and shows `contains` when given.
   */
  z.strictObject({
    kind: z.literal('document'),
    path: z
      .string()
      .min(5)
      .max(500)
      .refine((p) => /\.(docx|pptx|pdf|xlsx|xlsm)$/i.test(p), 'a .docx, .pptx, .pdf, .xlsx or .xlsm file'),
    contains: z.string().trim().min(1).max(SITE_CONTAINS_MAX).optional(),
  }),
]);
export type Evidence = z.infer<typeof evidenceSchema>;

const appKeySchema = z.string().regex(APP_KEY);

const planItemSchema = z.strictObject({
  title: z.string().trim().min(1).max(JOB_ITEM_TITLE_MAX),
  /**
   * What proves the step done. Agents (2026-12-19): a task with subtasks may leave it out; it is
   * then done once every subtask passed its own check.
   */
  evidence: evidenceSchema.optional(),
  /** P11-B8: the connected apps the step needs; missing ones are asked for before any work. */
  needs: z.array(appKeySchema).max(STEP_APPS_MAX).optional(),
  /** P11-B8: the step books or buys something, so it waits for the person's yes to the exact purchase. */
  pays: z.boolean().optional(),
  /** Agents (2026-12-19): the index of the task this one is a subtask of, an earlier step in the plan. */
  parent: z.number().int().min(0).max(JOB_ITEMS_MAX - 1).optional(),
  /** Agents (2026-12-19): the bot does the step itself, or hands it to helpers with its delegate tool. */
  by: z.enum(JOB_ITEM_BY).optional(),
  /** God mode: the earlier steps this one needs done first, by index. Left out: it needs none. */
  after: z.array(z.number().int().min(0).max(JOB_ITEMS_MAX - 1)).max(20).optional(),
});

/** How many tasks above a step: 0 for a top-level task. Assumes every parent comes earlier. */
export function planDepth(plan: readonly { readonly parent?: number | null | undefined }[], index: number): number {
  let depth = 0;
  for (let at = plan[index]?.parent; at !== undefined && at !== null; at = plan[at]?.parent) depth += 1;
  return depth;
}

export const planSchema = z
  .array(planItemSchema)
  .min(1)
  .max(JOB_ITEMS_MAX)
  .superRefine((plan, ctx) => {
    const hasChildren = new Set(plan.flatMap((item) => (item.parent === undefined ? [] : [item.parent])));
    plan.forEach((item, index) => {
      if (item.parent !== undefined && item.parent >= index) {
        ctx.addIssue({ code: 'custom', path: [index, 'parent'], message: 'a subtask comes after its task' });
        return;
      }
      if (item.after?.some((n) => n >= index)) ctx.addIssue({ code: 'custom', path: [index, 'after'], message: 'a step waits for earlier steps only' });
      if (planDepth(plan, index) >= JOB_TREE_DEPTH_MAX) {
        ctx.addIssue({ code: 'custom', path: [index, 'parent'], message: `at most ${JOB_TREE_DEPTH_MAX} levels` });
      }
      if (item.evidence === undefined && !hasChildren.has(index)) {
        ctx.addIssue({ code: 'custom', path: [index, 'evidence'], message: 'a step without subtasks needs evidence' });
      }
    });
  });
export type JobPlan = z.infer<typeof planSchema>;

/**
 * Why a job waits on the person (P11-B2). `cap`, `stuck`, `run_check`, `connect` and `purchase`
 * are the runner's own: `run_check` asks before a check runs a workspace script, which `prepared`
 * shows as it would run; `connect` (P11-B8) names in `apps` the apps the plan needs that are not
 * connected; `purchase` (P11-B8) asks for a yes before a step that books or buys goes through,
 * with what the bot got ready in `prepared`. `clarify` (P12-B11) holds, in `questions`, the few
 * questions the bot asked before planning; the plan is made once the person answered them.
 */
export const BLOCK_KINDS = ['login', 'payment', 'captcha', 'decision', 'cap', 'stuck', 'run_check', 'connect', 'purchase', 'clarify', 'secret', 'parked', 'god_over'] as const;
export type BlockKind = (typeof BLOCK_KINDS)[number];

/** What the bot may say it is blocked on: everything but the runner's own kinds. */
export const botBlockSchema = z.strictObject({
  kind: z.enum(['login', 'payment', 'captcha', 'decision']),
  question: z.string().trim().min(1).max(BLOCK_QUESTION_MAX),
  /** The work already done for the person: a draft, a filled form described, a chosen option. */
  prepared: z.string().max(BLOCK_PREPARED_MAX).optional(),
  /**
   * God mode (2026-12-17): a payment block's exact total, so God mode can count it against its cap
   * and let it through. Without it the purchase waits for the person's yes as before. `seller` is the
   * shop's web address or the name of the app that is paid: a yes over the cap holds only for it.
   */
  total: z.strictObject({ amount: z.number().finite().min(0).max(1_000_000), currency: z.string().regex(/^[A-Za-z]{3}$/), seller: z.string().trim().min(1).max(JOB_SELLER_MAX).optional() }).optional(),
});
export type BotBlock = z.infer<typeof botBlockSchema>;

const clarifyQuestionsSchema = z.array(z.string().trim().min(1).max(CLARIFY_QUESTION_MAX)).min(1).max(CLARIFY_QUESTIONS_MAX);

/** P12-B11: what a bot may ask once, before it plans: one to three short questions. */
export const clarifySchema = z.strictObject({ questions: clarifyQuestionsSchema });
export type Clarify = z.infer<typeof clarifySchema>;

export const jobBlockSchema = z.strictObject({
  kind: z.enum(BLOCK_KINDS),
  question: z.string().min(1).max(BLOCK_QUESTION_MAX),
  prepared: z.string().max(BLOCK_PREPARED_MAX).optional(),
  /** The item it stopped at, when there is one. */
  position: z.number().int().min(0).optional(),
  /** A `connect` block's missing apps, as steps name them. */
  apps: z.array(appKeySchema).min(1).max(CONNECT_APPS_MAX).optional(),
  /** A `clarify` block's questions, in the order the bot asked them. */
  questions: clarifyQuestionsSchema.optional(),
});
export type JobBlock = z.infer<typeof jobBlockSchema>;


/** Longest answer the person can give a blocked job. */
export const JOB_ANSWER_MAX = 2000;
/** Highest budget a job may have, in US dollars (as a bot's daily budget). */
export const JOB_BUDGET_MAX_USD = 1000;
/** Longest failure or proof text a job view carries per item. */
export const JOB_DETAIL_MAX = 500;

export const JOB_STATUSES = ['planning', 'running', 'blocked', 'done', 'failed', 'cancelled'] as const;
export type JobStatusName = (typeof JOB_STATUSES)[number];
export const JOB_ITEM_STATUSES = ['open', 'done', 'failed'] as const;
/** What a parked step needs. 'step': a command or action the judge parked. */
export const PARKED_KINDS = ['login', 'captcha', 'payment', 'secret', 'connect', 'decision', 'stuck', 'step'] as const;
export type ParkedKind = (typeof PARKED_KINDS)[number];

const jobRef = z.string().min(1).max(128);

/** One checklist item as the job view shows it. */
export const jobItemViewSchema = z.strictObject({
  position: z.number().int().min(0).max(JOB_ITEMS_MAX),
  title: z.string().min(1).max(JOB_ITEM_TITLE_MAX),
  /** Null for a task whose subtasks prove it (agents, 2026-12-19). */
  evidence: evidenceSchema.nullable(),
  status: z.enum(JOB_ITEM_STATUSES),
  attempts: z.number().int().min(0),
  lastFailure: z.string().max(JOB_DETAIL_MAX).nullable(),
  proof: z.string().max(JOB_DETAIL_MAX).nullable(),
  /** P11-B8: the apps the step needs and whether it books or buys. */
  needs: z.array(appKeySchema).max(STEP_APPS_MAX),
  pays: z.boolean(),
  /** P12-D1: the step's work is done and it is waiting for its mail or queue item. */
  waiting: z.literal(true).optional(),
  /** Agents (2026-12-19): the task this step is a subtask of, by position; absent for a top-level task. */
  parent: z.number().int().min(0).max(JOB_ITEMS_MAX).optional(),
  /** Agents (2026-12-19): planned for the bot itself or for helpers. */
  by: z.enum(JOB_ITEM_BY).optional(),
  /** God mode: the steps this one waits for, by position; absent when none. */
  after: z.array(z.number().int().min(0).max(JOB_ITEMS_MAX)).max(20).optional(),
  /** God mode: parked until the person does their part; absent otherwise. */
  parked: z.strictObject({ kind: z.enum(PARKED_KINDS), text: z.string().max(300) }).optional(),
});
export type JobItemView = z.infer<typeof jobItemViewSchema>;

/** A job as it crosses to the renderer (job.start, job.get and the job.updated push). */
/** P11-F4: what a job's runs used, each run counted once. */
export const jobUsageSchema = z.strictObject({
  inputTokens: z.number().int().min(0),
  outputTokens: z.number().int().min(0),
  /** Milliseconds the runs spent working. */
  workMs: z.number().int().min(0),
  runs: z.number().int().min(0),
});
export type JobUsageView = z.infer<typeof jobUsageSchema>;

/** P11-B11: at most this many helpers in a job's view, the latest. */
export const JOB_HELPERS_MAX = 200;
/** P11-B11: a helper's title, as the delegate tool takes it. */
export const JOB_HELPER_TITLE_MAX = 80;
export const JOB_HELPER_STATUSES = Object.freeze(['running', 'done', 'error', 'cancelled', 'budget'] as const);
export type JobHelperStatus = (typeof JOB_HELPER_STATUSES)[number];

/** P11-B11: one part a job's run handed to a helper: its title, how it stands, its chat and its cost. */
export const jobHelperSchema = z.strictObject({
  title: z.string().min(1).max(JOB_HELPER_TITLE_MAX),
  status: z.enum(JOB_HELPER_STATUSES),
  threadId: jobRef,
  costUsd: z.number().min(0),
  /** Agents (2026-12-19): the step whose turn started it, by position; absent for planning. */
  step: z.number().int().min(0).max(JOB_ITEMS_MAX).optional(),
  /** Agents (2026-12-19): 1 for a helper of the job's bot, 2 for a helper's own helper. */
  depth: z.number().int().min(1).max(2).optional(),
});
export type JobHelperView = z.infer<typeof jobHelperSchema>;

export const jobViewSchema = z.strictObject({
  id: jobRef,
  threadId: jobRef,
  goal: z.string().min(1).max(JOB_GOAL_MAX),
  status: z.enum(JOB_STATUSES),
  budgetUsd: z.number().min(0).max(JOB_BUDGET_MAX_USD).nullable(),
  block: jobBlockSchema.nullable(),
  items: z.array(jobItemViewSchema).max(JOB_ITEMS_MAX),
  spentUsd: z.number().min(0),
  /** P11-F4: part of spentUsd is an estimate, so it shows as approximate. */
  spentEstimated: z.boolean(),
  /** P11-F4: tokens and working time across the job's runs. */
  usage: jobUsageSchema,
  /** P11-B11: the helpers the job's runs started, oldest first; their spend and usage are in the totals above. */
  helpers: z.array(jobHelperSchema).max(JOB_HELPERS_MAX),
  /** Agents (2026-12-19): started with goal mode on: a failing step keeps getting new tries instead of asking. */
  persist: z.boolean().optional(),
  createdAt: z.string().max(64),
  updatedAt: z.string().max(64),
});
export type JobView = z.infer<typeof jobViewSchema>;

/** Most tries a goal can ask for on one step; past that, no limit is the honest word. */
export const JOB_TRIES_MAX = 1000;
export const jobTriesSchema = z.union([z.number().int().min(1).max(JOB_TRIES_MAX), z.literal('no_limit')]);
export type JobTries = z.infer<typeof jobTriesSchema>;

export const jobRequestSchemas = {
  // Start goal mode on a thread: one unfinished job per thread (JOB_OPEN otherwise).
  'job.start': z.strictObject({
    threadId: z.uuid(),
    goal: z.string().trim().min(1).max(JOB_GOAL_MAX),
    /** Stop and ask once the job's runs reported this much (USD). None: the bot's own budget still applies. */
    budgetUsd: z.number().positive().max(JOB_BUDGET_MAX_USD).optional(),
    /**
     * Agents (2026-12-19): the composer's Goal mode. The job keeps going until every check passes;
     * it stops only to ask what only the person can do, at a plan limit or budget, or when stopped.
     */
    persist: z.boolean().optional(),
    /** How often one step is tried before the job asks. Left out: 3, and 10 in Goal mode and in God mode. */
    tries: jobTriesSchema.optional(),
    secretOk,
  }),
  // The thread's newest job, finished or not; null when it never had one.
  'job.get': z.strictObject({ threadId: z.uuid() }),
  // The person's answer to the job's one question; answered false when it no longer waits.
  'job.answer': z.strictObject({
    jobId: jobRef,
    text: z.string().max(JOB_ANSWER_MAX).refine((t) => t.trim().length > 0, { message: 'Answer is empty' }),
    /** A new budget in USD, or null for none: how a `cap` block is answered. */
    budgetUsd: z.number().positive().max(JOB_BUDGET_MAX_USD).nullable().optional(),
    /**
     * How a `run_check` or `purchase` block is answered: true runs the script it showed or lets the
     * purchase go through; anything else refuses it.
     */
    approve: z.boolean().optional(),
    /** God mode: answer this one parked step while the others go on. */
    position: z.number().int().min(0).max(JOB_ITEMS_MAX).optional(),
    secretOk,
  }),
  // Stop the job and its running turn; cancelled false when it had already ended.
  'job.cancel': z.strictObject({ jobId: jobRef }),
} as const;

export const jobResponseSchemas = {
  'job.start': jobViewSchema,
  'job.get': jobViewSchema.nullable(),
  'job.answer': z.strictObject({ answered: z.boolean() }),
  'job.cancel': z.strictObject({ cancelled: z.boolean() }),
} as const;

export type JobChannel = keyof typeof jobRequestSchemas;
export type JobAnswerResponse = z.output<(typeof jobResponseSchemas)['job.answer']>;
export type JobCancelResponse = z.output<(typeof jobResponseSchemas)['job.cancel']>;

/** Why job.start was refused. */
export const JOB_ERROR_CODES = Object.freeze(['JOB_OPEN'] as const);
export type JobErrorCode = (typeof JOB_ERROR_CODES)[number];

export type JobUpdatedParseResult =
  | { ok: true; payload: JobView }
  | { ok: false; issues: { path: string; code: string }[] };

/** Main checks every job.updated payload before pushing it; the renderer checks it again. */
export function parseJobUpdatedPayload(payload: unknown): JobUpdatedParseResult {
  const result = jobViewSchema.safeParse(payload);
  if (result.success) return { ok: true, payload: result.data };
  return { ok: false, issues: result.error.issues.map((i) => ({ path: i.path.join('.'), code: i.code })) };
}
