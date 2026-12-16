import { z } from 'zod';

/**
 * Deep links (P12-I5): `majarra://` addresses another app, a mail or a web page can hand Majarra.
 * A link only ever opens something for the person to see: a bot's chat, a chat, the chat that holds
 * a long job, or a new chat with a draft. No link sends a message, starts a run or a job, approves
 * anything, or changes a setting, so a link written by anyone is safe to follow.
 *
 * The parser is strict on purpose: one scheme, four kinds, ids that must be UUIDs, and only the two
 * query keys a new chat reads. Anything else is refused, so a crafted link cannot smuggle in more.
 */

export const DEEP_LINK_SCHEME = 'majarra';
/** Longest link Majarra reads. Windows hands longer command lines, but no real link needs more. */
export const DEEP_LINK_MAX = 2048;
/** Longest draft a `majarra://new?text=` link may carry. The person still sees and sends it. */
export const DEEP_LINK_TEXT_MAX = 1000;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
// Controls and whitespace are never part of a link; a draft may hold line breaks and tabs only.
// eslint-disable-next-line no-control-regex
const LINK_FORBIDDEN = /[\u0000-\u0020\u007f-\u009f\u2028\u2029]/;
// eslint-disable-next-line no-control-regex
const TEXT_FORBIDDEN = /[\u0000-\u0008\u000b-\u001f\u007f-\u009f\u2028\u2029]/;

export const deepLinkSchema = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('bot'), botId: z.uuid() }),
  z.strictObject({ kind: z.literal('chat'), threadId: z.uuid() }),
  z.strictObject({ kind: z.literal('job'), threadId: z.uuid() }),
  z.strictObject({
    kind: z.literal('new'),
    botId: z.uuid().optional(),
    text: z.string().min(1).max(DEEP_LINK_TEXT_MAX).optional(),
  }),
]);
export type DeepLink = z.output<typeof deepLinkSchema>;

/**
 * What main pushes to Majarra's own window on DEEP_LINK_CHANNEL: a link, or (UX-10) main's own
 * "show the brief" when the person clicks the morning brief's notification. No address reads as that.
 */
export const deepLinkPayloadSchema = z.union([deepLinkSchema, z.strictObject({ kind: z.literal('brief') })]);
export type DeepLinkPayload = z.output<typeof deepLinkPayloadSchema>;

/**
 * The window asks once, after it can listen, for a link that arrived while it was still loading
 * (the link that launched Majarra, most often). Main hands it over once and forgets it.
 */
export const deepLinkRequestSchemas = {
  'deepLink.take': z.strictObject({}),
} as const;
export const deepLinkResponseSchemas = {
  'deepLink.take': z.strictObject({ link: deepLinkPayloadSchema.nullable() }),
} as const;

function uuidOrNull(value: string): string | null {
  return UUID.test(value) ? value.toLowerCase() : null;
}

function decodeOrNull(value: string): string | null {
  try {
    return decodeURIComponent(value.replace(/\+/g, ' '));
  } catch {
    return null;
  }
}

/**
 * Read a `majarra://` link. Returns null for anything that is not exactly one of:
 * `majarra://bot/<uuid>`, `majarra://chat/<uuid>` (or `thread/<uuid>`), `majarra://job/<chat uuid>`,
 * `majarra://new`, `majarra://new?bot=<uuid>`, `majarra://new?text=<text>` or both query keys.
 */
export function parseDeepLink(raw: unknown): DeepLink | null {
  if (typeof raw !== 'string' || raw.length === 0 || raw.length > DEEP_LINK_MAX) return null;
  if (LINK_FORBIDDEN.test(raw)) return null;
  const prefix = `${DEEP_LINK_SCHEME}://`;
  if (raw.slice(0, prefix.length).toLowerCase() !== prefix) return null;
  const rest = raw.slice(prefix.length);
  if (rest.includes('#')) return null;
  const queryAt = rest.indexOf('?');
  const pathPart = queryAt === -1 ? rest : rest.slice(0, queryAt);
  const query = queryAt === -1 ? null : rest.slice(queryAt + 1);
  const segments = pathPart.split('/');
  // Windows may add one trailing slash when it hands the link over.
  if (segments.length > 1 && segments[segments.length - 1] === '') segments.pop();
  const kind = (segments[0] ?? '').toLowerCase();

  if (kind === 'bot' || kind === 'chat' || kind === 'thread' || kind === 'job') {
    if (segments.length !== 2 || query !== null) return null;
    const id = uuidOrNull(segments[1] ?? '');
    if (!id) return null;
    if (kind === 'bot') return { kind: 'bot', botId: id };
    if (kind === 'job') return { kind: 'job', threadId: id };
    return { kind: 'chat', threadId: id };
  }

  if (kind !== 'new' || segments.length !== 1) return null;
  const link: { kind: 'new'; botId?: string; text?: string } = { kind: 'new' };
  if (query === null || query === '') return link;
  const seen = new Set<string>();
  for (const pair of query.split('&')) {
    const eq = pair.indexOf('=');
    if (eq <= 0) return null;
    const key = pair.slice(0, eq);
    if (seen.has(key)) return null;
    seen.add(key);
    const value = decodeOrNull(pair.slice(eq + 1));
    if (value === null) return null;
    if (key === 'bot') {
      const id = uuidOrNull(value);
      if (!id) return null;
      link.botId = id;
    } else if (key === 'text') {
      if (value.length === 0 || value.length > DEEP_LINK_TEXT_MAX || TEXT_FORBIDDEN.test(value)) return null;
      link.text = value;
    } else {
      return null;
    }
  }
  return link;
}

/** Spell a link the way parseDeepLink reads it, for a "Copy link" button. */
export function formatDeepLink(link: DeepLink): string {
  const prefix = `${DEEP_LINK_SCHEME}://`;
  switch (link.kind) {
    case 'bot':
      return `${prefix}bot/${link.botId}`;
    case 'chat':
      return `${prefix}chat/${link.threadId}`;
    case 'job':
      return `${prefix}job/${link.threadId}`;
    case 'new': {
      const parts: string[] = [];
      if (link.botId) parts.push(`bot=${link.botId}`);
      if (link.text) parts.push(`text=${encodeURIComponent(link.text)}`);
      return parts.length ? `${prefix}new?${parts.join('&')}` : `${prefix}new`;
    }
  }
}
