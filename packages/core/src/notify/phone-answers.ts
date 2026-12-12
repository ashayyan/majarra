import { createHash, randomBytes } from 'node:crypto';
import { PHONE_TOPIC_PATTERN, isPhoneServer, type JobBlock } from '@majarra/shared';

/**
 * P12-G3: answering a job's decision from the phone. A push for a `decision` block that has an
 * answer ready carries one ntfy button. Pressing it posts a one-use token to the person's answers
 * topic (their own topic with `-answers` after it); Majarra reads that topic and, for a token it
 * offered, answers the job with the ready answer, as if the person had pressed it in the app.
 *
 * Only a decision with a prepared answer can be answered this way. A payment, a purchase, a
 * sign-in, a human check, a cap, a script to run or a connection never gets a button: those keep
 * their own approval in the app. A token is 128 random bits, works once, for one block, for a day;
 * any other text on the topic is ignored. Nothing the topic says reaches a bot.
 */

/** How long a phone button works. */
export const PHONE_ANSWER_MS = 24 * 60 * 60 * 1000;
/** Buttons waiting at once; the oldest is dropped first. */
export const PHONE_ANSWERS_MAX = 20;
/** The most of the answers topic read in one look. */
export const PHONE_ANSWERS_READ_MAX = 64 * 1024;
export const PHONE_ANSWERS_TIMEOUT_MS = 10_000;

const TOKEN_PATTERN = /^[A-Za-z0-9_-]{22}$/;

/** The person's answers topic, beside the topic pushes go to. */
export function phoneAnswersTopic(topic: string): string {
  return `${topic}-answers`;
}

/** Same block, same key: the kind, the item and the words asked and prepared. */
export function phoneBlockKey(block: Pick<JobBlock, 'kind' | 'question' | 'prepared' | 'position'>): string {
  return createHash('sha256')
    .update(JSON.stringify([block.kind, block.position ?? null, block.question, block.prepared ?? null]))
    .digest('base64url');
}

/** Whether a phone button may answer this block. */
export function phoneAnswerable(block: Pick<JobBlock, 'kind' | 'prepared'> | undefined): boolean {
  return block?.kind === 'decision' && typeof block.prepared === 'string' && block.prepared.trim().length > 0;
}

interface Offer {
  readonly jobId: string;
  readonly blockKey: string;
  readonly until: number;
}

export class PhoneAnswers {
  readonly #offers = new Map<string, Offer>();
  readonly #now: () => number;
  readonly #random: (size: number) => Buffer;

  constructor(options: { now?: () => number; random?: (size: number) => Buffer } = {}) {
    this.#now = options.now ?? Date.now;
    this.#random = options.random ?? randomBytes;
  }

  /** A fresh token for this job's block. An earlier token for the same job stops working. */
  offer(jobId: string, blockKey: string): string {
    this.#sweep();
    for (const [token, o] of this.#offers) if (o.jobId === jobId) this.#offers.delete(token);
    while (this.#offers.size >= PHONE_ANSWERS_MAX) {
      const oldest = this.#offers.keys().next().value;
      if (oldest === undefined) break;
      this.#offers.delete(oldest);
    }
    const token = this.#random(16).toString('base64url');
    this.#offers.set(token, { jobId, blockKey, until: this.#now() + PHONE_ANSWER_MS });
    return token;
  }

  /** The offer behind a token, once: null for anything else, used, or past its day. */
  take(text: string): { jobId: string; blockKey: string } | null {
    this.#sweep();
    const token = text.trim();
    if (!TOKEN_PATTERN.test(token)) return null;
    const offer = this.#offers.get(token);
    if (!offer) return null;
    this.#offers.delete(token);
    return { jobId: offer.jobId, blockKey: offer.blockKey };
  }

  /** Forget a job's button: it was answered in the app, or it ended. */
  drop(jobId: string): void {
    for (const [token, o] of this.#offers) if (o.jobId === jobId) this.#offers.delete(token);
  }

  get waiting(): number {
    this.#sweep();
    return this.#offers.size;
  }

  #sweep(): void {
    const now = this.#now();
    for (const [token, o] of this.#offers) if (o.until <= now) this.#offers.delete(token);
  }
}

export interface PhoneAnswerMessage {
  readonly id: string;
  readonly text: string;
}

/**
 * One look at the answers topic for messages after `since` (an ntfy message id), or the last day
 * when there is none. Reads at most PHONE_ANSWERS_READ_MAX; follows no redirect. Resolves the
 * messages in order and the newest id; rejects on any failure.
 */
export async function pollPhoneAnswers(
  target: { server: string; topic: string },
  since: string | null,
  options: { fetch?: typeof fetch; timeoutMs?: number } = {},
): Promise<{ messages: PhoneAnswerMessage[]; last: string | null }> {
  if (!isPhoneServer(target.server) || !PHONE_TOPIC_PATTERN.test(target.topic)) throw new Error('Not a phone target');
  if (since !== null && !/^[A-Za-z0-9]{1,32}$/.test(since)) since = null;
  const url = new URL(target.server);
  url.pathname = `/${phoneAnswersTopic(target.topic)}/json`;
  url.search = `poll=1&since=${since ?? '24h'}`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), options.timeoutMs ?? PHONE_ANSWERS_TIMEOUT_MS);
  try {
    const response = await (options.fetch ?? fetch)(url.toString(), { method: 'GET', redirect: 'error', signal: controller.signal });
    if (!response.ok || !response.body) {
      void response.body?.cancel().catch(() => undefined);
      throw new Error('Phone answers refused');
    }
    const reader = response.body.getReader();
    const chunks: Uint8Array[] = [];
    let size = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > PHONE_ANSWERS_READ_MAX) {
        await reader.cancel().catch(() => undefined);
        break;
      }
      chunks.push(value);
    }
    const text = new TextDecoder().decode(Buffer.concat(chunks));
    const messages: PhoneAnswerMessage[] = [];
    let last = since;
    for (const line of text.split('\n')) {
      if (line.trim() === '') continue;
      let parsed: unknown;
      try {
        parsed = JSON.parse(line);
      } catch {
        continue;
      }
      if (typeof parsed !== 'object' || parsed === null) continue;
      const { id, event, message } = parsed as { id?: unknown; event?: unknown; message?: unknown };
      if (typeof id !== 'string' || !/^[A-Za-z0-9]{1,32}$/.test(id)) continue;
      last = id;
      if (event === 'message' && typeof message === 'string' && message.length <= 200) messages.push({ id, text: message });
    }
    return { messages, last };
  } finally {
    clearTimeout(timer);
  }
}
