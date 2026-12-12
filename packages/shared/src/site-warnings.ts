import { z } from 'zod';
import { JOB_GOAL_MAX } from './job.js';

/**
 * Site warnings (P12-D3): before a job starts, sites in its goal that often stop automated
 * browsers are named, so the person knows the bot may need them for a step there. A site is on
 * the list Majarra ships with, or was learned when the bot's own browser met a "prove you are
 * human" page there. A warning never stops the job.
 */

/** Most warnings for one goal. */
export const SITE_WARNINGS_MAX = 5;
/** Longest host name. */
export const SITE_HOST_MAX = 253;

export const SITE_WARNING_REASONS = Object.freeze(['known', 'learned'] as const);
export type SiteWarningReason = (typeof SITE_WARNING_REASONS)[number];

const hostSchema = z
  .string()
  .min(3)
  .max(SITE_HOST_MAX)
  .regex(/^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$/);

export const siteWarningSchema = z.strictObject({
  host: hostSchema,
  reason: z.enum(SITE_WARNING_REASONS),
});
export type SiteWarning = z.infer<typeof siteWarningSchema>;

export const siteWarningsRequestSchemas = {
  'job.siteWarnings': z.strictObject({ goal: z.string().max(JOB_GOAL_MAX) }),
} as const;

export const siteWarningsResponseSchemas = {
  'job.siteWarnings': z.strictObject({ warnings: z.array(siteWarningSchema).max(SITE_WARNINGS_MAX) }),
} as const;
export type SiteWarningsResponse = z.infer<(typeof siteWarningsResponseSchemas)['job.siteWarnings']>;
