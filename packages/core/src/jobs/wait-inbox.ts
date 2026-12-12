import { createServer, type IncomingMessage, type Server } from 'node:http';
import { timingSafeEqual } from 'node:crypto';
import { CHECK_NAME } from '@majarra/shared';
import type { MailWatch, QueueWatch } from './evidence.js';
import { readEvent, type IncomingEvent } from '../routines/event-receiver.js';

/** Most queues the app keeps. */
export const WAIT_QUEUES_MAX = 20;
/** Arrival times kept per queue; the oldest go first. */
export const WAIT_ARRIVALS_MAX = 200;
/** Largest body the receiver reads before it answers; the body itself is never kept. */
const BODY_MAX = 64 * 1024;

/**
 * P12-D1: the app's named queues, for job steps that wait on "an item arrived". It keeps only when
 * each item came, never what it said, so nothing a webhook sends can reach a bot.
 */
export class WaitInbox implements QueueWatch {
  readonly #arrivals = new Map<string, string[]>();
  readonly #now: () => number;

  constructor(names: readonly string[], options: { readonly now?: () => number } = {}) {
    this.#now = options.now ?? Date.now;
    for (const name of names) {
      if (this.#arrivals.size >= WAIT_QUEUES_MAX) break;
      if (CHECK_NAME.test(name)) this.#arrivals.set(name, []);
    }
  }

  names(): readonly string[] {
    return [...this.#arrivals.keys()];
  }

  /** One item arrived on `name`; false when there is no such queue. */
  push(name: string): boolean {
    const list = this.#arrivals.get(name);
    if (!list) return false;
    list.push(new Date(this.#now()).toISOString());
    if (list.length > WAIT_ARRIVALS_MAX) list.splice(0, list.length - WAIT_ARRIVALS_MAX);
    return true;
  }

  arrivals(name: string, since: string): number {
    const from = Date.parse(since);
    if (Number.isNaN(from)) return 0;
    return (this.#arrivals.get(name) ?? []).filter((at) => Date.parse(at) >= from).length;
  }
}

export interface QueueReceiver {
  readonly port: number;
  close(): Promise<void>;
}

const sameToken = (given: string, token: string): boolean => {
  const a = Buffer.from(given);
  const b = Buffer.from(token);
  return a.length === b.length && timingSafeEqual(a, b);
};

/** Reads and drops the body, so a sender gets its answer; false when it is too large. */
async function drain(req: IncomingMessage): Promise<boolean> {
  let size = 0;
  for await (const chunk of req) {
    size += (chunk as Buffer).length;
    if (size > BODY_MAX) return false;
  }
  return true;
}

/** Reads the body up to BODY_MAX; null when it is too large. */
async function readBody(req: IncomingMessage): Promise<Buffer | null> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    size += (chunk as Buffer).length;
    if (size > BODY_MAX) return null;
    chunks.push(chunk as Buffer);
  }
  return Buffer.concat(chunks);
}

/**
 * P12-D1: a small receiver for local tools: POST /queue/<name> with `Authorization: Bearer <token>`
 * adds one arrival. It listens on 127.0.0.1 only, needs the token, and keeps nothing of the body.
 * The app starts it only when the person set queues up.
 */
export async function startQueueReceiver(
  inbox: WaitInbox,
  options: {
    readonly token: string;
    readonly port?: number;
    readonly onArrival?: (name: string) => void;
    /** P12-S6: takes `POST /event/<source>/<name>`; without it, events are refused. */
    readonly onEvent?: (event: IncomingEvent) => void;
    readonly now?: () => number;
  },
): Promise<QueueReceiver> {
  if (options.token.length < 32) throw new Error('The queue token is too short');
  const server: Server = createServer((req, res) => {
    const answer = (status: number): void => {
      res.writeHead(status, { 'content-type': 'text/plain' }).end();
    };
    if (req.method === 'POST' && options.onEvent && (req.url ?? '').startsWith('/event/')) {
      const onEvent = options.onEvent;
      void readBody(req).then(
        (body) => {
          if (body === null) return answer(413);
          const reading = readEvent({
            path: req.url ?? '',
            headers: req.headers,
            body,
            token: options.token,
            nowSeconds: Math.floor((options.now ?? Date.now)() / 1000),
          });
          if (reading.kind === 'refused') return answer(reading.status);
          if (reading.kind === 'challenge') {
            res.writeHead(200, { 'content-type': 'text/plain' }).end(reading.challenge);
            return;
          }
          onEvent(reading.event);
          answer(202);
        },
        () => answer(400),
      );
      return;
    }
    const match = /^\/queue\/([^/?#]+)$/.exec(req.url ?? '');
    const auth = req.headers.authorization ?? '';
    if (req.method !== 'POST' || !match?.[1]) return answer(404);
    if (!auth.startsWith('Bearer ') || !sameToken(auth.slice(7), options.token)) return answer(401);
    const name = decodeURIComponent(match[1]);
    void drain(req).then(
      (fits) => {
        if (!fits) return answer(413);
        if (!inbox.push(name)) return answer(404);
        options.onArrival?.(name);
        answer(204);
      },
      () => answer(400),
    );
  });
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(options.port ?? 0, '127.0.0.1', () => resolve());
  });
  const address = server.address();
  const port = typeof address === 'object' && address !== null ? address.port : 0;
  return {
    port,
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}

/** What a mail search tool answered, as an MCP tool result. */
export interface MailSearchResult {
  readonly isError?: boolean;
  readonly structuredContent?: unknown;
  readonly content?: readonly { readonly type: string; readonly text?: string }[];
}

/** Quotes a term for a mail search; quotes inside it are dropped. */
const term = (s: string): string => `"${s.replace(/["\\]/g, '')}"`;

/**
 * P12-D1: a mail watch over a connected mail app's search tool that takes a Gmail-style query
 * (`from:… subject:… after:…`). It answers only whether something matched; the mail's words are
 * read here and dropped.
 */
export function searchMailWatch(
  search: (query: string, signal: AbortSignal) => Promise<MailSearchResult>,
): MailWatch {
  return async (query, signal) => {
    const after = Math.floor(Date.parse(query.since) / 1000);
    const parts = [
      ...(query.from !== undefined ? [`from:${term(query.from)}`] : []),
      ...(query.subject !== undefined ? [`subject:${term(query.subject)}`] : []),
      ...(Number.isFinite(after) ? [`after:${after}`] : []),
    ];
    const result = await search(parts.join(' '), signal);
    if (result.isError === true) throw new Error('The mail search failed');
    return foundAny(result);
  };
}

const LIST_KEYS = ['threads', 'messages', 'results', 'items', 'emails'];

function foundAny(result: MailSearchResult): boolean {
  const structured = result.structuredContent;
  if (structured !== null && typeof structured === 'object') {
    for (const key of LIST_KEYS) {
      const list = (structured as Record<string, unknown>)[key];
      if (Array.isArray(list)) return list.length > 0;
    }
  }
  for (const part of result.content ?? []) {
    if (part.type !== 'text' || part.text === undefined) continue;
    try {
      const parsed: unknown = JSON.parse(part.text);
      if (Array.isArray(parsed)) return parsed.length > 0;
      if (parsed !== null && typeof parsed === 'object') {
        for (const key of LIST_KEYS) {
          const list = (parsed as Record<string, unknown>)[key];
          if (Array.isArray(list)) return list.length > 0;
        }
      }
    } catch {
      // Not JSON: no way to tell a list from a "nothing found" sentence, so it is not a match.
    }
  }
  return false;
}
