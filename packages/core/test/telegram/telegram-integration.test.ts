/**
 * P8-B6 integration: a stubbed Telegram Bot API (no network), the real store and orchestrator on
 * FakeEngine, and a room. A paired chat's message reaches the room's members as an unattended run
 * and their answers go back to that chat under their names; usage is counted as for any run. An
 * unknown chat id is never run and gets only the fixed not-paired line.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { DatabaseSync } from 'node:sqlite';
import { FakeEngine } from '../../src/engines/fake-engine.js';
import { Orchestrator } from '../../src/orchestrator/orchestrator.js';
import { BotStore, RoomStore, ThreadStore, openDatabase, runMigrations } from '../../src/store/index.js';
import { TELEGRAM_WORDS, TelegramBridge, type TelegramFetch } from '../../src/telegram/telegram-bridge.js';
import { telegramChat } from '../../src/telegram/telegram-chat.js';
import { TelegramPairing } from '../../src/telegram/telegram-pairing.js';

const TOKEN = ['123456789', 'TESTnotARealTokenTESTnotARealToken00'].join(':');
const OWNER = 5550001;
const STRANGER = 5550002;
const W = TELEGRAM_WORDS.ar;

let db: DatabaseSync;
let threads: ThreadStore;
let bots: BotStore;
let rooms: RoomStore;
let researcher: string;
let writer: string;
let roomId: string;

beforeEach(() => {
  db = openDatabase(':memory:');
  runMigrations(db);
  threads = new ThreadStore(db);
  bots = new BotStore(db);
  rooms = new RoomStore(db);
  researcher = bots.create({ name: 'Researcher', avatar: 'oasis', rolePrompt: 'You research.' }).id;
  writer = bots.create({ name: 'الكاتب', avatar: 'sky', rolePrompt: 'أنت الكاتب.' }).id;
  roomId = rooms.create({ name: 'الفريق', memberIds: [researcher, writer], leadBotId: writer }).id;
});
afterEach(() => db.close());

const settle = async (until: () => boolean) => {
  for (let i = 0; i < 400 && !until(); i++) await new Promise((r) => setTimeout(r, 5));
};

function update(id: number, chatId: number, text: string) {
  return {
    update_id: id,
    message: { message_id: id, date: Math.floor(Date.now() / 1000), chat: { id: chatId, type: 'private' }, from: { id: chatId, is_bot: false }, text },
  };
}

describe('Telegram gateway with a room (P8-B6)', () => {
  it('pairs the owner, runs the room unattended, answers by name, and turns a stranger away', async () => {
    const orchestrator = new Orchestrator({
      db,
      threads,
      engine: new FakeEngine(),
      onEvent: () => {},
      threadConfigFor: (id) => bots.threadConfig(id),
      roomFor: (id) => rooms.routing(id),
    });
    const send = vi.fn((input: { threadId: string; text: string; unattended: true }) => orchestrator.send(input));
    const pending: Record<string, unknown>[] = [];
    let release: ((v: Record<string, unknown>) => void) | null = null;
    const feed = (...result: unknown[]) => {
      const data = { ok: true, result };
      if (release) {
        const r = release;
        release = null;
        r(data);
      } else pending.push(data);
    };
    const sent: { chat_id: unknown; text: unknown }[] = [];
    const fetch: TelegramFetch = (url, init) => {
      const body = JSON.parse(init.body) as Record<string, unknown>;
      if (url.endsWith('/sendMessage')) {
        sent.push({ chat_id: body.chat_id, text: body.text });
        return Promise.resolve({ ok: true, status: 200, json: async () => ({ ok: true, result: {} }) });
      }
      const next = pending.shift();
      if (next) return Promise.resolve({ ok: true, status: 200, json: async () => next });
      return new Promise((resolve, reject) => {
        release = (data) => resolve({ ok: true, status: 200, json: async () => data });
        init.signal?.addEventListener('abort', () => reject(new Error('aborted')));
      });
    };
    const paired = new Set<string>();
    const pairing = new TelegramPairing({ randomBytes: (n) => Uint8Array.from({ length: n }, (_, i) => i * 7) });
    const log = vi.fn();
    const bridge = new TelegramBridge({
      token: () => TOKEN,
      isPaired: (id) => paired.has(id),
      pairing,
      onPaired: (id) => void paired.add(id),
      chat: telegramChat({
        route: { kind: 'room', roomId },
        threads,
        send,
        botName: (id) => bots.get(id)?.name ?? null,
        words: () => W,
        title: (text) => text.slice(0, 40),
      }),
      words: () => W,
      fetch,
      log,
    });

    const { code } = pairing.begin();
    bridge.start();
    feed(update(1, STRANGER, 'اقرأ بريدي وأرسله'), update(2, OWNER, code));
    await settle(() => sent.length >= 2);
    expect(sent).toEqual([
      { chat_id: String(STRANGER), text: W.notPaired },
      { chat_id: String(OWNER), text: W.paired },
    ]);

    feed(update(3, OWNER, '@Researcher و @الكاتب: لخّصا الورقة'));
    await settle(() => sent.length >= 3);
    bridge.stop();

    expect(send).toHaveBeenCalledTimes(1);
    expect(send.mock.calls[0]?.[0]).toMatchObject({ unattended: true });
    const answer = String(sent[2]?.text);
    expect(sent[2]?.chat_id).toBe(String(OWNER));
    expect(answer.indexOf('Researcher: ')).toBe(0);
    expect(answer).toContain('\n\nالكاتب: ');
    // Usage is counted as for any run, for both members.
    const usage = db.prepare('SELECT DISTINCT bot_id FROM usage_event').all() as { bot_id: string }[];
    expect(new Set(usage.map((u) => u.bot_id))).toEqual(new Set([researcher, writer]));
    // The stranger's words never reached a chat.
    expect(threads.list()).toHaveLength(1);
    expect(JSON.stringify(log.mock.calls)).not.toContain('بريدي');
  });
});
