/**
 * Bots in Slack (P12-I1). The person makes their own Slack app with Socket Mode on, and gives
 * Majarra its app-level token (xapp-) and bot token (xoxb-), which stay in the vault. Majarra then
 * holds one WebSocket to Slack from the PC, so no public address is needed.
 *
 * Only direct messages to the app from the one Slack user the person named (the owner) count as
 * asks; every other event is acknowledged and dropped. Each ask starts or continues a Majarra chat
 * as an unattended run, so anything the bot would send or post waits on its card in Majarra until
 * the person presses Send there, and approvals stay on the PC. The answer goes back only to that
 * same direct message, in the Slack thread the ask came from; the app never posts in a channel.
 *
 * Nothing here logs message text, Slack ids or tokens: log entries carry an event name and, at
 * most, a short code or a count.
 */
import { replyWords } from '@majarra/shared';

export type SlackState = 'off' | 'connecting' | 'on' | 'failed';

/** Why the bridge stopped trying: a token Slack refused, or a token of the wrong kind. */
export type SlackFailure = 'SLACK_AUTH' | 'SLACK_NO_TOKENS' | 'SLACK_NOT_SOCKET_MODE';

/** What the bridge needs from a WebSocket; the global WebSocket fits. */
export interface SlackSocket {
  send(data: string): void;
  close(): void;
  addEventListener(type: 'message', listener: (event: { data: unknown }) => void): void;
  addEventListener(type: 'close' | 'error', listener: () => void): void;
}

/** What the bridge needs from fetch; the global fetch fits. */
export type SlackFetch = (
  url: string,
  init: { method: 'POST'; headers: Record<string, string>; body: string; signal?: AbortSignal },
) => Promise<{ readonly ok: boolean; readonly status: number; json(): Promise<unknown> }>;

export interface SlackChat {
  /** Start a new chat with the ask; returns its thread and the run that answers. */
  start(text: string): { threadId: string; runId: string };
  /** Continue a chat. Throws when the chat is still busy or gone. */
  continue(threadId: string, text: string): { runId: string };
  /** The run's last reply, or null when it wrote none. */
  replyFor(runId: string): string | null;
}

export interface SlackBridgeOptions {
  /** Read each time the bridge connects, so a new token applies on the next connect. */
  readonly tokens: () => { readonly app: string | null; readonly bot: string | null };
  readonly ownerId: string;
  readonly chat: SlackChat;
  readonly fetch: SlackFetch;
  readonly openSocket: (url: string) => SlackSocket;
  readonly log: (entry: { event: string; code?: string; count?: number }) => void;
  readonly onState?: (state: SlackState) => void;
  readonly setTimer?: (fn: () => void, ms: number) => unknown;
  readonly clearTimer?: (handle: unknown) => void;
}

const SLACK_API = 'https://slack.com/api/';
/** Waits between reconnects, in seconds; the last one repeats. */
export const SLACK_RECONNECT_SECONDS: readonly number[] = Object.freeze([1, 2, 5, 10, 30, 60]);
/** Slack threads remembered, oldest forgotten first. A forgotten thread's next message starts a new chat. */
export const SLACK_THREADS_MAX = 200;
/** Longest ask taken from Slack, in characters. */
export const SLACK_ASK_MAX = 4000;
/** Longest answer posted back, in characters; Slack's own limit is far higher. */
export const SLACK_ANSWER_MAX = 3500;
const API_TIMEOUT_MS = 15_000;

export const SLACK_WORDS = Object.freeze({
  busy: 'I am still working on your last message in this chat. Send this again once I answer.',
  failed: 'I could not start on that. Open Majarra on your PC to see why.',
  noAnswer: 'I stopped without an answer. Open Majarra on your PC to see this chat.',
  cut: '\n\n(The rest is in Majarra on your PC.)',
});

/** A Slack user id: U or W, then letters and digits. */
export const SLACK_USER_ID_PATTERN = /^[UW][A-Z0-9]{2,20}$/;
export const SLACK_APP_TOKEN_PATTERN = /^xapp-[A-Za-z0-9-]{10,250}$/;
export const SLACK_BOT_TOKEN_PATTERN = /^xoxb-[A-Za-z0-9-]{10,250}$/;

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const str = (v: unknown): string | null => (typeof v === 'string' && v.length > 0 && v.length <= 256 ? v : null);

/** Only a wss:// address on slack.com is opened, whatever apps.connections.open answered. */
export function isSlackSocketUrl(url: string): boolean {
  try {
    const u = new URL(url);
    return u.protocol === 'wss:' && (u.hostname === 'slack.com' || u.hostname.endsWith('.slack.com')) && u.username === '' && u.password === '';
  } catch {
    return false;
  }
}

/** The answer as posted: trimmed, cut at SLACK_ANSWER_MAX with a pointer to Majarra. */
export function slackAnswerText(reply: string | null): string {
  const text = replyWords(reply ?? '').trim();
  if (text.length === 0) return SLACK_WORDS.noAnswer;
  if (text.length <= SLACK_ANSWER_MAX) return text;
  return text.slice(0, SLACK_ANSWER_MAX).trimEnd() + SLACK_WORDS.cut;
}

/** An owner's direct message, read from a Socket Mode envelope; 'ignored' for anything else. */
export function readOwnerAsk(
  envelope: Record<string, unknown>,
  ownerId: string,
): { channel: string; threadTs: string; text: string } | 'ignored' {
  if (envelope.type !== 'events_api' || !isRecord(envelope.payload)) return 'ignored';
  const event = envelope.payload.event;
  if (!isRecord(event) || event.type !== 'message' || event.channel_type !== 'im') return 'ignored';
  // Edits, deletions, joins and bot posts (the app's own answers included) are never asks.
  if (event.subtype !== undefined || event.bot_id !== undefined || event.app_id !== undefined) return 'ignored';
  if (event.user !== ownerId) return 'ignored';
  const channel = str(event.channel);
  const ts = str(event.ts);
  if (!channel || !channel.startsWith('D') || !ts) return 'ignored';
  const text = typeof event.text === 'string' ? event.text.trim().slice(0, SLACK_ASK_MAX) : '';
  if (text.length === 0) return 'ignored';
  return { channel, threadTs: str(event.thread_ts) ?? ts, text };
}

export class SlackBridge {
  readonly #o: SlackBridgeOptions;
  readonly #setTimer: (fn: () => void, ms: number) => unknown;
  readonly #clearTimer: (handle: unknown) => void;
  #state: SlackState = 'off';
  #failure: SlackFailure | null = null;
  #socket: SlackSocket | null = null;
  #timer: unknown = null;
  #attempt = 0;
  #running = false;
  /** Slack DM thread (channel + thread ts) → Majarra thread. Insertion order is age. */
  readonly #threads = new Map<string, string>();
  /** Run id → where its answer goes. */
  readonly #pending = new Map<string, { channel: string; threadTs: string }>();

  constructor(options: SlackBridgeOptions) {
    this.#o = options;
    this.#setTimer = options.setTimer ?? ((fn, ms) => setTimeout(fn, ms));
    this.#clearTimer = options.clearTimer ?? ((h) => clearTimeout(h as ReturnType<typeof setTimeout>));
  }

  state(): SlackState {
    return this.#state;
  }

  failure(): SlackFailure | null {
    return this.#failure;
  }

  /** Connect and keep connected until stop(). Never throws. */
  start(): void {
    if (this.#running) return;
    this.#running = true;
    this.#failure = null;
    this.#attempt = 0;
    void this.#connect();
  }

  /** Close the socket and forget pending answers. Never throws. */
  stop(): void {
    this.#running = false;
    if (this.#timer !== null) this.#clearTimer(this.#timer);
    this.#timer = null;
    this.#dropSocket();
    this.#pending.clear();
    this.#threads.clear();
    this.#setState('off');
  }

  /** The orchestrator's run-ended hook: post the answer if Slack asked for this run. */
  runEnded(runId: string): void {
    const target = this.#pending.get(runId);
    if (!target) return;
    this.#pending.delete(runId);
    let reply: string | null;
    try {
      reply = this.#o.chat.replyFor(runId);
    } catch {
      reply = null;
    }
    void this.#post(target, slackAnswerText(reply), 'slack-answered');
  }

  #setState(state: SlackState): void {
    if (this.#state === state) return;
    this.#state = state;
    try {
      this.#o.onState?.(state);
    } catch {
      // A listener's failure never stops the bridge.
    }
  }

  #fail(code: SlackFailure): void {
    this.#running = false;
    this.#failure = code;
    this.#dropSocket();
    this.#setState('failed');
    this.#o.log({ event: 'slack-failed', code });
  }

  #dropSocket(): void {
    const socket = this.#socket;
    this.#socket = null;
    if (socket) {
      try {
        socket.close();
      } catch {
        // Already closed.
      }
    }
  }

  #retry(): void {
    if (!this.#running || this.#timer !== null) return;
    this.#dropSocket();
    this.#setState('connecting');
    const seconds = SLACK_RECONNECT_SECONDS[Math.min(this.#attempt, SLACK_RECONNECT_SECONDS.length - 1)] ?? 60;
    this.#attempt += 1;
    this.#timer = this.#setTimer(() => {
      this.#timer = null;
      void this.#connect();
    }, seconds * 1000);
  }

  async #api(token: string, method: string, body: Record<string, unknown>): Promise<Record<string, unknown> | null> {
    const controller = new AbortController();
    const timer = this.#setTimer(() => controller.abort(), API_TIMEOUT_MS);
    try {
      const response = await this.#o.fetch(SLACK_API + method, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json; charset=utf-8' },
        body: JSON.stringify(body),
        signal: controller.signal,
      });
      const data: unknown = await response.json();
      return isRecord(data) ? data : null;
    } catch {
      return null;
    } finally {
      this.#clearTimer(timer);
    }
  }

  async #connect(): Promise<void> {
    if (!this.#running) return;
    this.#setState('connecting');
    let tokens: { app: string | null; bot: string | null };
    try {
      tokens = this.#o.tokens();
    } catch {
      tokens = { app: null, bot: null };
    }
    if (!tokens.app || !tokens.bot) return this.#fail('SLACK_NO_TOKENS');
    if (!SLACK_APP_TOKEN_PATTERN.test(tokens.app) || !SLACK_BOT_TOKEN_PATTERN.test(tokens.bot)) {
      return this.#fail('SLACK_AUTH');
    }
    const opened = await this.#api(tokens.app, 'apps.connections.open', {});
    if (!this.#running) return;
    if (opened === null) return this.#retry();
    if (opened.ok !== true) {
      const error = typeof opened.error === 'string' ? opened.error : '';
      if (error === 'invalid_auth' || error === 'not_authed' || error === 'account_inactive' || error === 'token_revoked') {
        return this.#fail('SLACK_AUTH');
      }
      if (error === 'not_allowed_token_type' || error === 'socket_mode_not_enabled') return this.#fail('SLACK_NOT_SOCKET_MODE');
      this.#o.log({ event: 'slack-open-refused' });
      return this.#retry();
    }
    const url = typeof opened.url === 'string' ? opened.url : '';
    if (!isSlackSocketUrl(url)) return this.#retry();
    let socket: SlackSocket;
    try {
      socket = this.#o.openSocket(url);
    } catch {
      return this.#retry();
    }
    this.#socket = socket;
    const mine = () => this.#socket === socket;
    socket.addEventListener('message', (event) => {
      if (mine()) this.#onMessage(socket, event.data);
    });
    const lost = () => {
      if (!mine()) return;
      this.#o.log({ event: 'slack-disconnected' });
      this.#retry();
    };
    socket.addEventListener('close', lost);
    socket.addEventListener('error', lost);
  }

  #onMessage(socket: SlackSocket, data: unknown): void {
    let envelope: unknown;
    try {
      envelope = JSON.parse(typeof data === 'string' ? data : String(data));
    } catch {
      return;
    }
    if (!isRecord(envelope)) return;
    if (envelope.type === 'hello') {
      this.#attempt = 0;
      this.#setState('on');
      this.#o.log({ event: 'slack-connected' });
      return;
    }
    if (envelope.type === 'disconnect') {
      // Slack asks for a fresh connection now and then; reconnect at once.
      this.#attempt = 0;
      this.#retry();
      return;
    }
    // Every envelope is acknowledged, asks or not, so Slack does not send it again.
    const envelopeId = str(envelope.envelope_id);
    if (envelopeId) {
      try {
        socket.send(JSON.stringify({ envelope_id: envelopeId }));
      } catch {
        // A lost socket reconnects; Slack resends what was not acknowledged.
      }
    }
    const ask = readOwnerAsk(envelope, this.#o.ownerId);
    if (ask === 'ignored') {
      if (envelope.type === 'events_api') this.#o.log({ event: 'slack-ignored' });
      return;
    }
    this.#onAsk(ask);
  }

  #onAsk(ask: { channel: string; threadTs: string; text: string }): void {
    const key = `${ask.channel}:${ask.threadTs}`;
    const known = this.#threads.get(key);
    let runId: string;
    try {
      if (known !== undefined) {
        runId = this.#o.chat.continue(known, ask.text).runId;
      } else {
        const started = this.#o.chat.start(ask.text);
        runId = started.runId;
        this.#remember(key, started.threadId);
      }
    } catch (error) {
      const busy = error instanceof Error && error.name === 'ThreadBusyError';
      this.#o.log({ event: 'slack-ask-refused', code: busy ? 'busy' : 'failed' });
      void this.#post(ask, busy ? SLACK_WORDS.busy : SLACK_WORDS.failed, 'slack-refusal-posted');
      return;
    }
    this.#pending.set(runId, { channel: ask.channel, threadTs: ask.threadTs });
    this.#o.log({ event: 'slack-asked' });
  }

  #remember(key: string, threadId: string): void {
    this.#threads.set(key, threadId);
    while (this.#threads.size > SLACK_THREADS_MAX) {
      const oldest = this.#threads.keys().next().value;
      if (oldest === undefined) break;
      this.#threads.delete(oldest);
    }
  }

  async #post(target: { channel: string; threadTs: string }, text: string, event: string): Promise<void> {
    let bot: string | null;
    try {
      bot = this.#o.tokens().bot;
    } catch {
      bot = null;
    }
    // Only ever a direct message channel: the app never posts in a channel.
    if (!bot || !target.channel.startsWith('D')) {
      this.#o.log({ event: 'slack-post-failed', code: 'no-token' });
      return;
    }
    const answer = await this.#api(bot, 'chat.postMessage', { channel: target.channel, thread_ts: target.threadTs, text });
    if (answer?.ok === true) this.#o.log({ event });
    else this.#o.log({ event: 'slack-post-failed', code: answer === null ? 'network' : 'refused' });
  }
}
