import { randomBytes } from 'node:crypto';
import { PHONE_TOPIC_PATTERN, isPhoneServer, type PhoneErrorCode } from '@majarra/shared';
import { phoneAnswersTopic } from './phone-answers.js';

/**
 * One push to the person's phone through an ntfy server (P11-B2). A single JSON POST to the
 * server's root names the topic; ntfy's app on the phone, subscribed to that topic, shows it.
 * Nothing else is sent: no account, no device id, no key. The request follows no redirect, gives up
 * after `timeoutMs`, and reads none of the answer's body.
 */

/** Longest title and body a push carries; longer text is cut with an ellipsis. */
export const PUSH_TITLE_MAX = 80;
export const PUSH_BODY_MAX = 300;
export const PUSH_TIMEOUT_MS = 10_000;

export interface PhonePush {
  readonly title: string;
  readonly body: string;
  /** High buzzes even when the phone is set to quiet for ordinary pushes. */
  readonly urgent?: boolean;
  /**
   * P12-G3: one button that answers a job's decision: pressing it posts `token` to the person's
   * answers topic on the same server. Nothing else is in the button.
   */
  readonly answer?: { readonly label: string; readonly token: string };
}

export interface PhoneTarget {
  readonly server: string;
  readonly topic: string;
}

export class PhonePushError extends Error {
  constructor(readonly code: PhoneErrorCode) {
    super(code);
    this.name = 'PhonePushError';
  }
}

export interface PushOptions {
  readonly fetch?: typeof fetch;
  readonly timeoutMs?: number;
}

/** A fresh topic: `majarra-` and 24 URL-safe characters from 18 random bytes. */
export function newPhoneTopic(random: (size: number) => Buffer = randomBytes): string {
  const topic = `majarra-${random(18).toString('base64url')}`;
  if (!PHONE_TOPIC_PATTERN.test(topic)) throw new Error('Could not make a phone topic');
  return topic;
}

/** One line of plain text, cut to `max` characters. Control characters become spaces. */
function plain(text: string, max: number): string {
  // eslint-disable-next-line no-control-regex
  const line = text.replace(/[\u0000-\u001f\u007f\u2028\u2029]+/g, ' ').replace(/\s+/g, ' ').trim();
  const chars = [...line];
  return chars.length <= max ? line : `${chars.slice(0, max - 1).join('').trimEnd()}…`;
}

/** Send one push. Resolves once the server took it; rejects with a PhonePushError code otherwise. */
export async function sendPhonePush(target: PhoneTarget, push: PhonePush, options: PushOptions = {}): Promise<void> {
  if (!isPhoneServer(target.server) || !PHONE_TOPIC_PATTERN.test(target.topic)) throw new PhonePushError('PHONE_REFUSED');
  const doFetch = options.fetch ?? fetch;
  const root = new URL(target.server);
  root.pathname = '/';
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), options.timeoutMs ?? PUSH_TIMEOUT_MS);
  let response: Response;
  try {
    response = await doFetch(root.toString(), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        topic: target.topic,
        title: plain(push.title, PUSH_TITLE_MAX),
        message: plain(push.body, PUSH_BODY_MAX),
        priority: push.urgent ? 4 : 3,
        ...(push.answer && {
          actions: [
            {
              action: 'http',
              label: plain(push.answer.label, 40),
              url: new URL(`/${phoneAnswersTopic(target.topic)}`, root).toString(),
              method: 'POST',
              body: push.answer.token,
              clear: true,
            },
          ],
        }),
      }),
      redirect: 'error',
      signal: controller.signal,
    });
  } catch {
    throw new PhonePushError(controller.signal.aborted ? 'PHONE_TIMEOUT' : 'PHONE_UNREACHABLE');
  } finally {
    clearTimeout(timer);
  }
  // The answer's body is never read: nothing in it is needed.
  void response.body?.cancel().catch(() => undefined);
  if (!response.ok) throw new PhonePushError('PHONE_REFUSED');
}
