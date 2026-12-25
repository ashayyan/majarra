import { describe, expect, it, vi } from 'vitest';
import {
  SLACK_ANSWER_MAX,
  SLACK_THREADS_MAX,
  SLACK_WORDS,
  SlackBridge,
  isSlackSocketUrl,
  readOwnerAsk,
  slackAnswerText,
  type SlackChat,
  type SlackFetch,
  type SlackSocket,
} from '../../src/slack/slack-bridge.js';

const OWNER = 'U012ABCDEF';
// Built at run time so no token-shaped text sits in the source (secret scanners).
const APP = ['xapp', 'TEST', 'NOTAREALTOKEN00'].join('-');
const BOT = ['xoxb', 'TEST', 'NOTAREALTOKEN00'].join('-');

class FakeSocket implements SlackSocket {
  sent: string[] = [];
  closed = false;
  readonly listeners = new Map<string, ((event: { data: unknown }) => void)[]>();
  send(data: string): void {
    this.sent.push(data);
  }
  close(): void {
    this.closed = true;
  }
  addEventListener(type: string, listener: (event: { data: unknown }) => void): void {
    this.listeners.set(type, [...(this.listeners.get(type) ?? []), listener]);
  }
  emit(type: string, data?: unknown): void {
    for (const l of this.listeners.get(type) ?? []) l({ data: typeof data === 'string' ? data : JSON.stringify(data) });
  }
}

function dm(extra: Record<string, unknown> = {}, envelopeId = 'e1') {
  return {
    envelope_id: envelopeId,
    type: 'events_api',
    payload: { event: { type: 'message', channel_type: 'im', user: OWNER, channel: 'D0AAA', ts: '100.1', text: 'Find me a flight', ...extra } },
  };
}

function setup(over: { tokens?: { app: string | null; bot: string | null }; open?: Record<string, unknown> } = {}) {
  const sockets: FakeSocket[] = [];
  const posts: { method: string; token: string; body: Record<string, unknown> }[] = [];
  const fetch = vi.fn<SlackFetch>(async (url, init) => {
    const method = url.replace('https://slack.com/api/', '');
    const body = JSON.parse(init.body) as Record<string, unknown>;
    posts.push({ method, token: init.headers.Authorization ?? '', body });
    const data = method === 'apps.connections.open' ? (over.open ?? { ok: true, url: 'wss://wss-primary.slack.com/link/?ticket=t' }) : { ok: true };
    return { ok: true, status: 200, json: async () => data };
  });
  let runs = 0;
  const chat: SlackChat = {
    start: vi.fn(() => ({ threadId: 'th1', runId: `r${++runs}` })),
    continue: vi.fn(() => ({ runId: `r${++runs}` })),
    replyFor: vi.fn(() => 'Here is the flight.'),
  };
  const timers: (() => void)[] = [];
  const log = vi.fn();
  const states: string[] = [];
  const bridge = new SlackBridge({
    tokens: () => over.tokens ?? { app: APP, bot: BOT },
    ownerId: OWNER,
    chat,
    fetch,
    openSocket: () => {
      const s = new FakeSocket();
      sockets.push(s);
      return s;
    },
    log,
    onState: (s) => states.push(s),
    setTimer: (fn, ms) => {
      if (ms >= 1000 && ms < 15_000) timers.push(fn);
      return {};
    },
    clearTimer: () => {},
  });
  return { bridge, sockets, posts, fetch, chat, timers, log, states };
}

function at<T>(list: readonly T[], i: number): T {
  const v = list[i];
  if (v === undefined) throw new Error(`nothing at ${i}`);
  return v;
}

const flush = () => new Promise((r) => setTimeout(r, 0));

describe('readOwnerAsk', () => {
  it('takes only the owner’s own direct messages', () => {
    expect(readOwnerAsk(dm(), OWNER)).toEqual({ channel: 'D0AAA', threadTs: '100.1', text: 'Find me a flight' });
    expect(readOwnerAsk(dm({ thread_ts: '99.0' }), OWNER)).toMatchObject({ threadTs: '99.0' });
    expect(readOwnerAsk(dm({ user: 'U999OTHER' }), OWNER)).toBe('ignored');
    expect(readOwnerAsk(dm({ channel_type: 'channel', channel: 'C0AAA' }), OWNER)).toBe('ignored');
    expect(readOwnerAsk(dm({ channel: 'C0AAA' }), OWNER)).toBe('ignored');
    expect(readOwnerAsk(dm({ subtype: 'message_changed' }), OWNER)).toBe('ignored');
    expect(readOwnerAsk(dm({ bot_id: 'B1' }), OWNER)).toBe('ignored');
    expect(readOwnerAsk(dm({ text: '   ' }), OWNER)).toBe('ignored');
    expect(readOwnerAsk({ type: 'slash_commands', payload: {} }, OWNER)).toBe('ignored');
  });
});

describe('isSlackSocketUrl', () => {
  it('opens only a wss address on slack.com', () => {
    expect(isSlackSocketUrl('wss://wss-primary.slack.com/link/?ticket=1')).toBe(true);
    expect(isSlackSocketUrl('wss://slack.com.evil.test/link')).toBe(false);
    expect(isSlackSocketUrl('ws://wss-primary.slack.com/link')).toBe(false);
    expect(isSlackSocketUrl('not a url')).toBe(false);
  });
});

describe('slackAnswerText', () => {
  it('cuts long answers and fills an empty one', () => {
    expect(slackAnswerText(null)).toBe(SLACK_WORDS.noAnswer);
    expect(slackAnswerText('  ')).toBe(SLACK_WORDS.noAnswer);
    expect(slackAnswerText('Up.\n\n```majarra-done\n{}\n```')).toBe('Up.');
    const long = slackAnswerText('a'.repeat(SLACK_ANSWER_MAX + 50));
    expect(long.endsWith(SLACK_WORDS.cut)).toBe(true);
    expect(long.length).toBe(SLACK_ANSWER_MAX + SLACK_WORDS.cut.length);
  });
});

describe('SlackBridge', () => {
  it('connects with the app token and answers the owner in the same DM thread', async () => {
    const t = setup();
    t.bridge.start();
    await flush();
    expect(t.posts[0]).toMatchObject({ method: 'apps.connections.open', token: `Bearer ${APP}` });
    const socket = at(t.sockets, 0);
    socket.emit('message', { type: 'hello' });
    expect(t.bridge.state()).toBe('on');
    socket.emit('message', dm());
    expect(socket.sent).toEqual([JSON.stringify({ envelope_id: 'e1' })]);
    expect(t.chat.start).toHaveBeenCalledWith('Find me a flight');
    t.bridge.runEnded('r1');
    await flush();
    expect(t.posts[1]).toEqual({
      method: 'chat.postMessage',
      token: `Bearer ${BOT}`,
      body: { channel: 'D0AAA', thread_ts: '100.1', text: 'Here is the flight.' },
    });
    // A run Slack did not start posts nothing.
    t.bridge.runEnded('r9');
    await flush();
    expect(t.posts).toHaveLength(2);
  });

  it('continues the same chat for a reply in the Slack thread', async () => {
    const t = setup();
    t.bridge.start();
    await flush();
    const socket = at(t.sockets, 0);
    socket.emit('message', dm());
    socket.emit('message', dm({ ts: '101.0', thread_ts: '100.1', text: 'The cheaper one' }, 'e2'));
    expect(t.chat.continue).toHaveBeenCalledWith('th1', 'The cheaper one');
    expect(t.chat.start).toHaveBeenCalledTimes(1);
  });

  it('acknowledges but drops everyone else, and logs no text or ids', async () => {
    const t = setup();
    t.bridge.start();
    await flush();
    const socket = at(t.sockets, 0);
    socket.emit('message', dm({ user: 'U999OTHER' }));
    expect(socket.sent).toHaveLength(1);
    expect(t.chat.start).not.toHaveBeenCalled();
    const logged = JSON.stringify(t.log.mock.calls);
    expect(logged).not.toContain('Find me');
    expect(logged).not.toContain('U999');
    expect(logged).not.toContain('D0AAA');
    expect(logged).not.toContain('xoxb');
  });

  it('says so in Slack when the chat is still busy', async () => {
    const t = setup();
    t.bridge.start();
    await flush();
    const socket = at(t.sockets, 0);
    socket.emit('message', dm());
    vi.mocked(t.chat.continue).mockImplementationOnce(() => {
      const error = new Error('busy');
      error.name = 'ThreadBusyError';
      throw error;
    });
    socket.emit('message', dm({ ts: '101.0', thread_ts: '100.1' }, 'e2'));
    await flush();
    expect(t.posts.at(-1)?.body).toMatchObject({ text: SLACK_WORDS.busy, thread_ts: '100.1' });
  });

  it('stops trying on a refused token and on missing tokens', async () => {
    const refused = setup({ open: { ok: false, error: 'invalid_auth' } });
    refused.bridge.start();
    await flush();
    expect(refused.bridge.state()).toBe('failed');
    expect(refused.bridge.failure()).toBe('SLACK_AUTH');
    expect(refused.timers).toHaveLength(0);

    const none = setup({ tokens: { app: null, bot: BOT } });
    none.bridge.start();
    await flush();
    expect(none.bridge.failure()).toBe('SLACK_NO_TOKENS');
    expect(none.fetch).not.toHaveBeenCalled();
  });

  it('reconnects after a lost socket or a disconnect message', async () => {
    const t = setup();
    t.bridge.start();
    await flush();
    at(t.sockets, 0).emit('close');
    expect(t.bridge.state()).toBe('connecting');
    expect(t.timers).toHaveLength(1);
    at(t.timers, 0)();
    await flush();
    expect(t.sockets).toHaveLength(2);
    at(t.sockets, 1).emit('message', { type: 'disconnect', reason: 'refresh_requested' });
    expect(at(t.sockets, 1).closed).toBe(true);
    expect(t.timers).toHaveLength(2);
  });

  it('stop closes the socket and forgets pending answers', async () => {
    const t = setup();
    t.bridge.start();
    await flush();
    at(t.sockets, 0).emit('message', dm());
    t.bridge.stop();
    expect(at(t.sockets, 0).closed).toBe(true);
    expect(t.bridge.state()).toBe('off');
    t.bridge.runEnded('r1');
    await flush();
    expect(t.posts).toHaveLength(1);
  });

  it('forgets the oldest Slack threads past the cap', async () => {
    const t = setup();
    let n = 0;
    vi.mocked(t.chat.start).mockImplementation(() => ({ threadId: `th${++n}`, runId: `r${n}` }));
    t.bridge.start();
    await flush();
    const socket = at(t.sockets, 0);
    for (let i = 0; i <= SLACK_THREADS_MAX; i++) socket.emit('message', dm({ ts: `${i}.0` }, `e${i}`));
    socket.emit('message', dm({ ts: '500.0', thread_ts: '0.0' }, 'x'));
    expect(t.chat.start).toHaveBeenCalledTimes(SLACK_THREADS_MAX + 2);
    socket.emit('message', dm({ ts: '501.0', thread_ts: `${SLACK_THREADS_MAX}.0` }, 'y'));
    expect(t.chat.continue).toHaveBeenCalledTimes(1);
  });
});
