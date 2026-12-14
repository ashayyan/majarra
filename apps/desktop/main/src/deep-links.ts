import { DEEP_LINK_CHANNEL, DEEP_LINK_SCHEME, deepLinkPayloadSchema, parseDeepLink, type DeepLink, type DeepLinkPayload } from '@majarra/shared';
import type { PushTarget } from './run-events.js';

/**
 * Deep links (P12-I5). Windows starts Majarra with a `majarra://` link on its command line, or, when
 * Majarra already runs, hands the link to the running copy through second-instance. Either way the
 * link is read with parseDeepLink and only ever opens something in Majarra's own window: a bot's
 * chat, a chat, the chat that holds a job, or a new chat's draft. Nothing here sends or starts work.
 */

/** The last argument that is a link Majarra reads, or null. Flags and paths are never parsed. */
export function findDeepLink(argv: readonly string[]): DeepLink | null {
  const prefix = `${DEEP_LINK_SCHEME}:`;
  let found: DeepLink | null = null;
  for (const arg of argv) {
    if (typeof arg !== 'string' || arg.slice(0, prefix.length).toLowerCase() !== prefix) continue;
    const link = parseDeepLink(arg);
    if (link) found = link;
  }
  return found;
}

/**
 * Holds a link until Majarra's window can take it. The window calls take() once its listener is
 * on (deepLink.take); after that, links go straight to it until the page loads again.
 */
export class DeepLinkInbox {
  readonly #target: () => PushTarget | null;
  #pending: DeepLinkPayload | null = null;
  #listening = false;

  constructor(target: () => PushTarget | null) {
    this.#target = target;
  }

  /** A link arrived. Sent now when the window listens, otherwise kept (the newest one wins). */
  receive(link: DeepLinkPayload): void {
    const parsed = deepLinkPayloadSchema.safeParse(link);
    if (!parsed.success) return;
    if (this.#listening && this.#send(parsed.data)) return;
    this.#pending = parsed.data;
  }

  /** The window is listening now: hand over what waited, once. */
  take(): DeepLinkPayload | null {
    this.#listening = true;
    const link = this.#pending;
    this.#pending = null;
    return link;
  }

  /** The window started loading again, so its listener is gone until it asks again. */
  reset(): void {
    this.#listening = false;
  }

  #send(link: DeepLinkPayload): boolean {
    const target = this.#target();
    if (!target || target.isDestroyed()) return false;
    try {
      target.send(DEEP_LINK_CHANNEL, link);
      return true;
    } catch {
      return false;
    }
  }
}
