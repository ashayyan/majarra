import { randomBytes } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { searchMailWatch, startQueueReceiver, WaitInbox, type IncomingEvent, type MailWatch, type QueueReceiver } from '@majarra/core';

/**
 * P12-D1: the queues a job step may wait on, from `dataDir/inbound.json`:
 * `{"queues": ["deploy-done", "form-reply"], "port": 47615}`. Without the file there are no
 * queues and no receiver: nothing listens. With it, a receiver listens on 127.0.0.1 only and
 * takes `POST /queue/<name>` with `Authorization: Bearer <token>`. The token is made once and kept
 * in `dataDir/inbound-token` for the person's own tools to read; it is never logged.
 *
 * P12-S6: `"events": true` in the same file also starts the receiver for routines that wait for an
 * event: `POST /event/<source>/<name>` with the Bearer token, or with the service's own signature
 * made with the token as the webhook secret (GitHub, Slack, Sentry, Linear, PagerDuty).
 */
export const WAIT_QUEUES_FILE = 'inbound.json';
export const WAIT_QUEUE_TOKEN_FILE = 'inbound-token';

export interface WaitQueues {
  readonly inbox: WaitInbox;
  readonly receiver: QueueReceiver | null;
}

const NO_QUEUES: WaitQueues = { inbox: new WaitInbox([]), receiver: null };

function readToken(dataDir: string): string {
  const file = path.join(dataDir, WAIT_QUEUE_TOKEN_FILE);
  try {
    const kept = readFileSync(file, 'utf8').trim();
    if (/^[A-Za-z0-9_-]{43,}$/.test(kept)) return kept;
  } catch {
    // No token yet: make one below.
  }
  const token = randomBytes(32).toString('base64url');
  writeFileSync(file, `${token}\n`, { mode: 0o600 });
  return token;
}

/** Reads the queues file and starts the receiver when it names queues. Never throws. */
export async function openWaitQueues(
  dataDir: string,
  onSkip: (why: string) => void = () => {},
  onEvent?: (event: IncomingEvent) => void,
): Promise<WaitQueues> {
  let parsed: Record<string, unknown>;
  try {
    const json = JSON.parse(readFileSync(path.join(dataDir, WAIT_QUEUES_FILE), 'utf8')) as unknown;
    if (typeof json !== 'object' || json === null || Array.isArray(json)) {
      onSkip('not-an-object');
      return NO_QUEUES;
    }
    parsed = json as Record<string, unknown>;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') onSkip('not-json');
    return NO_QUEUES;
  }
  const names = Array.isArray(parsed.queues) ? parsed.queues.filter((q): q is string => typeof q === 'string') : [];
  const inbox = new WaitInbox(names);
  const events = parsed.events === true && onEvent !== undefined;
  if (inbox.names().length === 0 && !events) return NO_QUEUES;
  const port = typeof parsed.port === 'number' && Number.isInteger(parsed.port) && parsed.port >= 1024 && parsed.port <= 65_535 ? parsed.port : 0;
  try {
    const receiver = await startQueueReceiver(inbox, { token: readToken(dataDir), port, ...(events && { onEvent }) });
    return { inbox, receiver };
  } catch {
    onSkip('receiver-failed');
    return NO_QUEUES;
  }
}

/** A connected mail app's search tool, as the connector bridge names it. Gmail's query syntax only. */
export const MAIL_SEARCH = /^gmail\d*__(search_threads|search_messages|search_emails)$/;

/** What the bridge needs to look for mail. */
export interface MailTools {
  list(): Promise<readonly { readonly name: string }[]>;
  call(name: string, args: Readonly<Record<string, unknown>>, signal?: AbortSignal): Promise<{ readonly text: string; readonly isError: boolean }>;
}

/**
 * P12-D1: a mail watch over the person's connected Gmail. It asks the search tool for matches after
 * the wait began and keeps only whether one came; the mail's words are dropped here.
 */
export function connectedMailWatch(tools: MailTools): MailWatch {
  return searchMailWatch(async (query, signal) => {
    const tool = (await tools.list()).find((t) => MAIL_SEARCH.test(t.name));
    if (!tool) throw new Error('No mail search tool is connected');
    const result = await tools.call(tool.name, { query }, signal);
    // The bridge puts a line about untrusted data first; the tool's own answer follows it.
    const cut = result.text.indexOf('\n\n');
    const body = cut === -1 ? result.text : result.text.slice(cut + 2);
    return { isError: result.isError, content: [{ type: 'text', text: body }] };
  });
}

/** Whether a mail app the watch can search is connected now. */
export const mailConnected = (connections: readonly { readonly name: string; readonly status: string }[]): boolean =>
  connections.some((c) => c.status === 'connected' && /gmail/i.test(c.name));
