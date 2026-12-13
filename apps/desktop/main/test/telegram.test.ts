import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { TelegramPairing, type TelegramBridge } from '@majarra/core';
import { TelegramRuleError } from '../src/ipc-router.js';
import { TELEGRAM_TOKEN_LABEL, createTelegram, readTelegramSaved, type TelegramGate, type TelegramVault } from '../src/telegram.js';

// Built at run time so no token-shaped text sits in the source (secret scanners).
const TOKEN = ['123456789', 'TESTnotARealTokenTESTnotARealToken00'].join(':');
const BOT_ID = '00000000-0000-4000-8000-000000000001';
const ROOM_ID = '00000000-0000-4000-8000-000000000002';

const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

function setup(clip = '') {
  const dir = mkdtempSync(path.join(tmpdir(), 'majarra-telegram-'));
  dirs.push(dir);
  const store = new Map<string, string>();
  const vault: TelegramVault = {
    get: (l) => store.get(l) ?? null,
    put: async (l, v) => void store.set(l, v),
    has: (l) => store.has(l),
    delete: (l) => store.delete(l),
  };
  const clipboard = { text: clip };
  const bridges: { route: unknown; gate: TelegramGate; bridge: TelegramBridge }[] = [];
  const log = vi.fn();
  const audit = vi.fn();
  let now = Date.UTC(2026, 11, 12, 9, 0, 0);
  const make = () =>
    createTelegram({
      dataDir: dir,
      vault: () => vault,
      readClipboard: async () => clipboard.text,
      clearClipboard: () => {
        clipboard.text = '';
      },
      pairing: new TelegramPairing({ now: () => now, randomBytes: (n) => Uint8Array.from({ length: n }, (_, i) => i + 3) }),
      makeBridge: (route, gate) => {
        const bridge = { start: vi.fn(), stop: vi.fn(), state: () => 'on' as const, failure: () => null } as unknown as TelegramBridge;
        bridges.push({ route, gate, bridge });
        return bridge;
      },
      botExists: (id) => id === BOT_ID,
      roomExists: (id) => id === ROOM_ID,
      log,
      audit,
    });
  return { dir, store, clipboard, bridges, log, audit, make, tick: (ms: number) => (now += ms) };
}

const settings = (dir: string) => JSON.parse(readFileSync(path.join(dir, 'settings.json'), 'utf8')) as Record<string, unknown>;

describe('readTelegramSaved', () => {
  it('reads only a well-formed choice', () => {
    expect(readTelegramSaved({ enabled: true, route: { kind: 'bot', botId: BOT_ID }, paired: ['5550001'] })).toEqual({
      enabled: true,
      route: { kind: 'bot', botId: BOT_ID },
      paired: ['5550001'],
    });
    expect(readTelegramSaved({ enabled: true, route: { kind: 'room', roomId: '../x' }, paired: [] })).toBeNull();
    expect(readTelegramSaved({ enabled: true, route: { kind: 'chat' }, paired: ['-100', 'x'] })).toBeNull();
    expect(readTelegramSaved(null)).toBeNull();
  });
});

describe('createTelegram (P8-B6)', () => {
  it('starts off, with no token, nothing paired and nothing saved', () => {
    expect(setup().make().get()).toEqual({
      enabled: false,
      route: { kind: 'chat' },
      token: false,
      paired: 0,
      pairing: null,
      state: 'off',
      failure: null,
    });
  });

  it('takes the token from the clipboard only when it has the right shape, then clears the clipboard', async () => {
    const t = setup('not a token');
    const tg = t.make();
    await expect(tg.pasteToken()).rejects.toThrow(TelegramRuleError);
    await expect(tg.pasteToken()).rejects.toMatchObject({ code: 'TELEGRAM_TOKEN_SHAPE' });
    expect(t.store.size).toBe(0);
    expect(t.clipboard.text).toBe('not a token');
    t.clipboard.text = `  ${TOKEN}\n`;
    expect((await tg.pasteToken()).token).toBe(true);
    expect(t.store.get(TELEGRAM_TOKEN_LABEL)).toBe(TOKEN);
    expect(t.clipboard.text).toBe('');
    await expect(tg.pasteToken()).rejects.toMatchObject({ code: 'TELEGRAM_CLIPBOARD_EMPTY' });
    expect(t.audit).toHaveBeenCalledWith('secret_put', 'Telegram bot token');
    expect(JSON.stringify(t.log.mock.calls)).not.toContain(TOKEN);
  });

  it('turns on only with the token and a live bot or room, and remembers the choice', () => {
    const t = setup();
    const tg = t.make();
    expect(() => tg.set({ enabled: true, route: { kind: 'chat' } })).toThrow(expect.objectContaining({ code: 'TELEGRAM_NEEDS_TOKEN' }));
    t.store.set(TELEGRAM_TOKEN_LABEL, TOKEN);
    expect(() => tg.set({ enabled: true, route: { kind: 'bot', botId: ROOM_ID } })).toThrow(
      expect.objectContaining({ code: 'TELEGRAM_TARGET_GONE' }),
    );
    const view = tg.set({ enabled: true, route: { kind: 'room', roomId: ROOM_ID } });
    expect(view).toMatchObject({ enabled: true, route: { kind: 'room', roomId: ROOM_ID }, state: 'on' });
    expect(t.bridges).toHaveLength(1);
    expect(t.bridges[0]?.route).toEqual({ kind: 'room', roomId: ROOM_ID });
    expect(t.bridges[0]?.bridge.start).toHaveBeenCalled();
    expect(settings(t.dir).telegram).toEqual({ enabled: true, route: { kind: 'room', roomId: ROOM_ID }, paired: [] });
    expect(JSON.stringify(settings(t.dir))).not.toContain(TOKEN);

    // Turning off stops polling.
    tg.set({ enabled: false, route: { kind: 'room', roomId: ROOM_ID } });
    expect(t.bridges[0]?.bridge.stop).toHaveBeenCalled();

    // A new Majarra reads the choice and polls again only if it was on.
    tg.set({ enabled: true, route: { kind: 'bot', botId: BOT_ID } });
    t.make().start();
    expect(t.bridges.at(-1)?.route).toEqual({ kind: 'bot', botId: BOT_ID });
  });

  it('a bot or room that is gone by the next start answers as a plain chat', () => {
    const t = setup();
    t.store.set(TELEGRAM_TOKEN_LABEL, TOKEN);
    t.make().set({ enabled: true, route: { kind: 'room', roomId: ROOM_ID } });
    const later = createTelegramWithGoneRoom(t);
    later.start();
    expect(t.bridges.at(-1)?.route).toEqual({ kind: 'chat' });
  });

  it('pairs a chat with the one-time code, only while on, and unpairs on ask', () => {
    const t = setup();
    const tg = t.make();
    expect(() => tg.pair()).toThrow(expect.objectContaining({ code: 'TELEGRAM_NEEDS_ON' }));
    t.store.set(TELEGRAM_TOKEN_LABEL, TOKEN);
    tg.set({ enabled: true, route: { kind: 'chat' } });
    const shown = tg.pair().pairing;
    expect(shown?.code).toMatch(/^[A-HJ-NP-Z2-9]{8}$/);
    const gate = t.bridges[0]?.gate;
    if (!gate || !shown) throw new Error('no gate');
    expect(gate.isPaired('5550001')).toBe(false);
    expect(gate.pairing.attempt(shown.code)).toBe('match');
    gate.onPaired('5550001');
    expect(gate.isPaired('5550001')).toBe(true);
    expect(tg.get()).toMatchObject({ paired: 1, pairing: null });
    expect(settings(t.dir).telegram).toMatchObject({ paired: ['5550001'] });
    // The window never sees a chat id.
    expect(JSON.stringify(tg.get())).not.toContain('5550001');

    const view = tg.unpair();
    expect(view.paired).toBe(0);
    expect(gate.isPaired('5550001')).toBe(false);
  });

  it('keeps at most five paired chats; the oldest goes first', () => {
    const t = setup();
    t.store.set(TELEGRAM_TOKEN_LABEL, TOKEN);
    const tg = t.make();
    tg.set({ enabled: true, route: { kind: 'chat' } });
    const gate = t.bridges[0]?.gate;
    for (let i = 1; i <= 6; i++) gate?.onPaired(`555000${i}`);
    expect(tg.get().paired).toBe(5);
    expect(gate?.isPaired('5550001')).toBe(false);
    expect(gate?.isPaired('5550006')).toBe(true);
  });

  it('a code runs out, and turning off drops it', () => {
    const t = setup();
    t.store.set(TELEGRAM_TOKEN_LABEL, TOKEN);
    const tg = t.make();
    tg.set({ enabled: true, route: { kind: 'chat' } });
    tg.pair();
    t.tick(11 * 60_000);
    expect(tg.get().pairing).toBeNull();
    tg.pair();
    tg.set({ enabled: false, route: { kind: 'chat' } });
    expect(tg.get().pairing).toBeNull();
  });

  it('forget turns off, unpairs every chat and deletes the token', () => {
    const t = setup();
    t.store.set(TELEGRAM_TOKEN_LABEL, TOKEN);
    const tg = t.make();
    tg.set({ enabled: true, route: { kind: 'chat' } });
    t.bridges[0]?.gate.onPaired('5550001');
    const view = tg.forget();
    expect(t.bridges[0]?.bridge.stop).toHaveBeenCalled();
    expect(view).toMatchObject({ enabled: false, token: false, paired: 0, state: 'off' });
    expect(t.store.has(TELEGRAM_TOKEN_LABEL)).toBe(false);
    expect(t.audit).toHaveBeenCalledWith('secret_delete', 'Telegram bot token');
  });
});

function createTelegramWithGoneRoom(t: ReturnType<typeof setup>) {
  return createTelegram({
    dataDir: t.dir,
    vault: () => ({ get: () => TOKEN, put: async () => {}, has: () => true, delete: () => true }),
    readClipboard: () => '',
    clearClipboard: () => {},
    makeBridge: (route, gate) => {
      const bridge = { start: vi.fn(), stop: vi.fn(), state: () => 'on' as const, failure: () => null } as unknown as TelegramBridge;
      t.bridges.push({ route, gate, bridge });
      return bridge;
    },
    botExists: () => false,
    roomExists: () => false,
    log: () => {},
  });
}
