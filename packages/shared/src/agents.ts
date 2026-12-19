import { z } from 'zod';

/**
 * Agents (owner, 2026-12-19): how many helpers (sub-agents) a chat's bot may start. A bot hands
 * parts of its work to helpers with the `delegate` tool; each chat sets how many one call may
 * start and how many run at once. A helper may split its own part once more (depth 2), within the
 * same chat's limits. Money is not counted here: a paid API key keeps its own budget per call, and
 * the plan limits of a subscription stop runs as usual.
 */

/** Helpers one delegate call may start, by default and at most. */
export const HELPERS_PER_TASK_DEFAULT = 16;
export const HELPERS_PER_TASK_MAX = 50;
/** Helpers that run at the same time, by default and at most. */
export const HELPERS_PARALLEL_DEFAULT = 3;
export const HELPERS_PARALLEL_MAX = 8;
/** How deep helpers go: the chat's bot is depth 0, its helpers 1, their helpers 2 (the last). */
export const HELPERS_DEPTH_MAX = 2;

export const helperLimitsSchema = z.strictObject({
  perTask: z.number().int().min(1).max(HELPERS_PER_TASK_MAX),
  parallel: z.number().int().min(1).max(HELPERS_PARALLEL_MAX),
});
export type HelperLimits = z.infer<typeof helperLimitsSchema>;

/** The limits a chat has when the person never set them. */
export const DEFAULT_HELPER_LIMITS: HelperLimits = Object.freeze({ perTask: HELPERS_PER_TASK_DEFAULT, parallel: HELPERS_PARALLEL_DEFAULT });

/** A stored pair as the limits it means: a missing or out-of-range value is the default. */
export function helperLimitsOf(perTask: number | null | undefined, parallel: number | null | undefined): HelperLimits {
  const ok = (v: number | null | undefined, max: number): v is number => typeof v === 'number' && Number.isInteger(v) && v >= 1 && v <= max;
  return {
    perTask: ok(perTask, HELPERS_PER_TASK_MAX) ? perTask : HELPERS_PER_TASK_DEFAULT,
    parallel: ok(parallel, HELPERS_PARALLEL_MAX) ? parallel : HELPERS_PARALLEL_DEFAULT,
  };
}

const threadId = z.uuid();

export const agentsRequestSchemas = {
  // A chat's helper limits (the defaults when never set). A helper's chat answers with its top chat's.
  'thread.helpers': z.strictObject({ threadId }),
  // Set a chat's helper limits; null goes back to the defaults. Not a room's chat, nor a helper's.
  'thread.setHelpers': z.strictObject({ threadId, limits: helperLimitsSchema.nullable() }),
} as const;

export const agentsResponseSchemas = {
  'thread.helpers': helperLimitsSchema,
  'thread.setHelpers': helperLimitsSchema,
} as const;

export type AgentsChannel = keyof typeof agentsRequestSchemas;
