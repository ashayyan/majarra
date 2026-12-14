/**
 * `majarra://` links in Majarra's window (P12-I5). Main already read each link with parseDeepLink;
 * this side checks the shape again and turns it into something to open. A link never sends a
 * message or starts a run: a new chat's text only lands in the composer for the person to send.
 */
import type { MajarraBridge } from '../bridge';

/** Mirrors DEEP_LINK_TEXT_MAX in packages/shared/src/deep-link.ts. */
export const DEEP_LINK_TEXT_MAX = 1000;

export type DeepLinkView =
  | { kind: 'bot'; botId: string }
  | { kind: 'chat'; threadId: string }
  | { kind: 'job'; threadId: string }
  | { kind: 'new'; botId?: string; text?: string }
  // Main's push when the brief's notification is clicked; no link reads as this.
  | { kind: 'brief' };

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const isId = (v: unknown): v is string => typeof v === 'string' && UUID.test(v);

function keysAre(raw: Record<string, unknown>, allowed: readonly string[]): boolean {
  return Object.keys(raw).every((k) => allowed.includes(k));
}

/** One deepLink.open payload, or null when it is not exactly one of the four kinds. */
export function readDeepLink(raw: unknown): DeepLinkView | null {
  if (!isRecord(raw)) return null;
  switch (raw.kind) {
    case 'bot':
      return keysAre(raw, ['kind', 'botId']) && isId(raw.botId) ? { kind: 'bot', botId: raw.botId } : null;
    case 'chat':
    case 'job':
      return keysAre(raw, ['kind', 'threadId']) && isId(raw.threadId) ? { kind: raw.kind, threadId: raw.threadId } : null;
    case 'new': {
      if (!keysAre(raw, ['kind', 'botId', 'text'])) return null;
      const { botId, text } = raw;
      if (botId !== undefined && !isId(botId)) return null;
      if (text !== undefined && (typeof text !== 'string' || text.length === 0 || text.length > DEEP_LINK_TEXT_MAX)) return null;
      return { kind: 'new', ...(botId !== undefined && { botId }), ...(text !== undefined && { text }) };
    }
    case 'brief':
      return keysAre(raw, ['kind']) ? { kind: 'brief' } : null;
    default:
      return null;
  }
}

/** Listen for links while the window is open; a no-op without the push. Bad payloads are dropped. */
export function onDeepLink(bridge: MajarraBridge, listener: (link: DeepLinkView) => void): () => void {
  if (!bridge.onDeepLink) return () => undefined;
  return bridge.onDeepLink((payload) => {
    const link = readDeepLink(payload);
    if (link) listener(link);
  });
}

/** The link that waited while the window loaded (most often the one that started Majarra), or null. */
export async function takeDeepLink(bridge: MajarraBridge): Promise<DeepLinkView | null> {
  let answer: unknown;
  try {
    answer = await bridge.invoke('deepLink.take', {});
  } catch {
    return null;
  }
  if (!isRecord(answer) || answer.ok !== true || !isRecord(answer.data)) return null;
  return answer.data.link === null ? null : readDeepLink(answer.data.link);
}
