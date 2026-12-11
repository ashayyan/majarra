import { z } from 'zod';

/**
 * Job news on the person's phone (P11-B2). Majarra sends one short push through an ntfy server
 * (ntfy.sh by default, or the person's own): the person installs the ntfy app and subscribes to
 * the topic Majarra made for them. The topic is the only address, so anyone who has it can read
 * the pushes: it is long and random, a new one can be made at any time, and the goal's own words
 * stay off the phone unless the person turns them on.
 */

export const PHONE_SERVER_DEFAULT = 'https://ntfy.sh';
export const PHONE_SERVER_MAX = 200;
/** Majarra makes topics as `majarra-` plus 24 random URL-safe characters. */
export const PHONE_TOPIC_PATTERN = /^majarra-[A-Za-z0-9_-]{24}$/;

/** An https server root: no user, password, query, fragment or path beyond "/". */
export function isPhoneServer(value: unknown): value is string {
  if (typeof value !== 'string' || value.length > PHONE_SERVER_MAX) return false;
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return false;
  }
  return (
    url.protocol === 'https:' &&
    url.username === '' &&
    url.password === '' &&
    url.search === '' &&
    url.hash === '' &&
    (url.pathname === '/' || url.pathname === '') &&
    !value.includes('?') &&
    !value.includes('#')
  );
}

const serverSchema = z.string().max(PHONE_SERVER_MAX).refine(isPhoneServer, { message: 'An https server address with no path' });

export const phoneSettingsSchema = z.strictObject({
  /** Send pushes at all. Off until the person turns it on. */
  enabled: z.boolean(),
  server: serverSchema,
  topic: z.string().regex(PHONE_TOPIC_PATTERN),
  /** Put the goal's words in the push. Off by default: the push goes through a server Majarra does not run. */
  showGoal: z.boolean(),
});
export type PhoneSettings = z.output<typeof phoneSettingsSchema>;

export const phoneRequestSchemas = {
  'phone.get': z.strictObject({}),
  /** Save the choices; `newTopic` makes a fresh topic, so whoever had the old one hears nothing more. */
  'phone.set': z.strictObject({
    enabled: z.boolean(),
    server: serverSchema,
    showGoal: z.boolean(),
    newTopic: z.boolean().optional(),
  }),
  /** Send one test push now, whether or not pushes are on. */
  'phone.test': z.strictObject({}),
} as const;

export const phoneResponseSchemas = {
  'phone.get': phoneSettingsSchema,
  'phone.set': phoneSettingsSchema,
  'phone.test': z.strictObject({ sent: z.literal(true) }),
} as const;

export type PhoneChannel = keyof typeof phoneRequestSchemas;
export type PhoneTestResponse = z.output<(typeof phoneResponseSchemas)['phone.test']>;

/** Unreachable (offline, DNS, TLS), refused (the server said no), or too slow. */
export const PHONE_ERROR_CODES = Object.freeze(['PHONE_UNREACHABLE', 'PHONE_REFUSED', 'PHONE_TIMEOUT'] as const);
export type PhoneErrorCode = (typeof PHONE_ERROR_CODES)[number];
