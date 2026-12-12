import { createHmac, timingSafeEqual } from 'node:crypto';
import { EVENT_NAME, EVENT_SOURCES, EVENT_TEXT_MAX, type EventSource } from '@majarra/shared';

/** How old a Slack request may be before it is refused, so an old one can't be sent again. */
export const SLACK_MAX_AGE_SECONDS = 5 * 60;

/** One event that came in: which source, its name, and its body as text (outside data). */
export interface IncomingEvent {
  readonly source: EventSource;
  readonly name: string;
  readonly text: string;
}

/** What the receiver answers: an event to fire, a Slack challenge to echo, or a refusal. */
export type EventReading =
  | { readonly kind: 'event'; readonly event: IncomingEvent }
  | { readonly kind: 'challenge'; readonly challenge: string }
  | { readonly kind: 'refused'; readonly status: 401 | 404 | 400 };

type Headers = Readonly<Record<string, string | readonly string[] | undefined>>;

const header = (headers: Headers, name: string): string => {
  const value = headers[name];
  return (Array.isArray(value) ? value[0] : value) ?? '';
};

const same = (given: string, expected: string): boolean => {
  const a = Buffer.from(given);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
};

const hmac = (secret: string, data: string | Buffer): string => createHmac('sha256', secret).update(data).digest('hex');

/** Whether the request carries `Authorization: Bearer <token>`. Every source may use this. */
const hasBearer = (headers: Headers, token: string): boolean => {
  const auth = header(headers, 'authorization');
  return auth.startsWith('Bearer ') && same(auth.slice(7), token);
};

/**
 * Whether a service's own signature over the body checks out, with the app's inbound token as the
 * signing secret (the person pastes the token as the webhook secret). Sources with no signature of
 * their own (a plain webhook, Teams, Gmail) use the Bearer token only.
 */
function signed(source: EventSource, headers: Headers, body: Buffer, token: string, nowSeconds: number): boolean {
  switch (source) {
    case 'github': {
      const sig = header(headers, 'x-hub-signature-256');
      return sig.startsWith('sha256=') && same(sig.slice(7), hmac(token, body));
    }
    case 'slack': {
      const ts = header(headers, 'x-slack-request-timestamp');
      const sig = header(headers, 'x-slack-signature');
      const at = Number(ts);
      if (!/^\d+$/.test(ts) || Math.abs(nowSeconds - at) > SLACK_MAX_AGE_SECONDS) return false;
      return sig.startsWith('v0=') && same(sig.slice(3), hmac(token, `v0:${ts}:${body.toString('utf8')}`));
    }
    case 'sentry':
      return same(header(headers, 'sentry-hook-signature'), hmac(token, body));
    case 'linear':
      return same(header(headers, 'linear-signature'), hmac(token, body));
    case 'pagerduty': {
      const expected = `v1=${hmac(token, body)}`;
      return header(headers, 'x-pagerduty-signature')
        .split(',')
        .some((part) => same(part.trim(), expected));
    }
    default:
      return false;
  }
}

/** The body as one line of text, cut to EVENT_TEXT_MAX: JSON is compacted, anything else kept as is. */
export function eventText(body: Buffer): string {
  const raw = body.toString('utf8');
  let text = raw;
  try {
    text = JSON.stringify(JSON.parse(raw));
  } catch {
    // Not JSON: keep the text.
  }
  return text.slice(0, EVENT_TEXT_MAX);
}

/**
 * P12-S6: reads `POST /event/<source>/<name>`. The source must be one the app knows and the name
 * must be a plain event name. The request must carry the Bearer token or the source's own
 * signature made with it. A Slack URL check is answered with its challenge, after the signature.
 * The body becomes the event's text, which a routine only ever sees as quoted outside data.
 */
export function readEvent(input: {
  readonly path: string;
  readonly headers: Headers;
  readonly body: Buffer;
  readonly token: string;
  readonly nowSeconds: number;
}): EventReading {
  const match = /^\/event\/([^/?#]+)\/([^/?#]+)$/.exec(input.path);
  if (!match?.[1] || !match[2]) return { kind: 'refused', status: 404 };
  let source: string;
  let name: string;
  try {
    source = decodeURIComponent(match[1]);
    name = decodeURIComponent(match[2]).toLowerCase();
  } catch {
    return { kind: 'refused', status: 400 };
  }
  if (!(EVENT_SOURCES as readonly string[]).includes(source) || !EVENT_NAME.test(name)) return { kind: 'refused', status: 404 };
  const known = source as EventSource;
  if (!hasBearer(input.headers, input.token) && !signed(known, input.headers, input.body, input.token, input.nowSeconds)) {
    return { kind: 'refused', status: 401 };
  }
  if (known === 'slack') {
    try {
      const parsed = JSON.parse(input.body.toString('utf8')) as unknown;
      if (parsed !== null && typeof parsed === 'object' && (parsed as Record<string, unknown>).type === 'url_verification') {
        const challenge = (parsed as Record<string, unknown>).challenge;
        if (typeof challenge === 'string' && /^[A-Za-z0-9_-]{1,200}$/.test(challenge)) return { kind: 'challenge', challenge };
        return { kind: 'refused', status: 400 };
      }
    } catch {
      // Not JSON: an ordinary event.
    }
  }
  return { kind: 'event', event: { source: known, name, text: eventText(input.body) } };
}
