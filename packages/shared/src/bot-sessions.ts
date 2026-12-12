import { z } from 'zod';

/**
 * P12-M1: sign-ins the bots' own browser remembers. Pages the bots open keep their cookies in the
 * bots' partition, so a site the person signed in to once stays signed in. Only the site's name
 * and how many cookies it keeps cross IPC: never a cookie's name or value, and the browser never
 * keeps a password (sign-ins are typed by the person or filled by their password manager).
 */

export const BOT_SESSIONS_MAX = 500;
export const BOT_SITE_MAX = 253;

/** A host name in lower case: letters, digits, hyphens and dots, at least one dot. */
export const botSiteSchema = z
  .string()
  .min(3)
  .max(BOT_SITE_MAX)
  .regex(/^(?=.*\.)[a-z0-9-]+(\.[a-z0-9-]+)+$/);

export const botSessionSiteSchema = z.strictObject({
  site: botSiteSchema,
  cookies: z.number().int().positive(),
});
export type BotSessionSite = z.output<typeof botSessionSiteSchema>;

export const botSessionRequestSchemas = {
  'botSessions.list': z.strictObject({}),
  /** Sign the bots out of one site: its cookies and stored data go. */
  'botSessions.signOut': z.strictObject({ site: botSiteSchema }),
  /** Sign the bots out of every site. */
  'botSessions.signOutAll': z.strictObject({}),
} as const;

export const botSessionResponseSchemas = {
  'botSessions.list': z.strictObject({ sites: z.array(botSessionSiteSchema).max(BOT_SESSIONS_MAX) }),
  'botSessions.signOut': z.strictObject({ removed: z.number().int().nonnegative() }),
  'botSessions.signOutAll': z.strictObject({ removed: z.number().int().nonnegative() }),
} as const;

export type BotSessionsListResponse = z.output<(typeof botSessionResponseSchemas)['botSessions.list']>;
export type BotSessionsSignOutResponse = z.output<(typeof botSessionResponseSchemas)['botSessions.signOut']>;
