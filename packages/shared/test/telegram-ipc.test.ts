import { describe, expect, it } from 'vitest';
import { parseIpcRequest, telegramResponseSchemas } from '../src/index.js';

const BOT = '00000000-0000-4000-8000-000000000001';

describe('telegram IPC (P8-B6)', () => {
  it('takes on or off and where messages go, never a token', () => {
    expect(parseIpcRequest('telegram.set', { enabled: true, route: { kind: 'chat' } }).ok).toBe(true);
    expect(parseIpcRequest('telegram.set', { enabled: true, route: { kind: 'bot', botId: BOT } }).ok).toBe(true);
    expect(parseIpcRequest('telegram.set', { enabled: false, route: { kind: 'room', roomId: BOT } }).ok).toBe(true);
    expect(parseIpcRequest('telegram.set', { enabled: true, route: { kind: 'room', botId: BOT } }).ok).toBe(false);
    expect(parseIpcRequest('telegram.set', { enabled: true, route: { kind: 'chat' }, token: '1:x' }).ok).toBe(false);
    expect(parseIpcRequest('telegram.pasteToken', {}).ok).toBe(true);
    expect(parseIpcRequest('telegram.pasteToken', { value: '1:x' }).ok).toBe(false);
    expect(parseIpcRequest('telegram.pair', {}).ok).toBe(true);
    expect(parseIpcRequest('telegram.pair', { chatId: '5' }).ok).toBe(false);
    expect(parseIpcRequest('telegram.unpair', {}).ok).toBe(true);
    expect(parseIpcRequest('telegram.forget', {}).ok).toBe(true);
  });

  it('answers carry whether the token is saved and how many chats are paired, never a token or a chat id', () => {
    const view = {
      enabled: true,
      route: { kind: 'bot', botId: BOT },
      token: true,
      paired: 1,
      pairing: { code: 'K7QM4XPA', expiresAt: '2026-12-12T09:10:00.000Z' },
      state: 'on',
      failure: null,
    };
    expect(telegramResponseSchemas['telegram.get'].safeParse(view).success).toBe(true);
    expect(telegramResponseSchemas['telegram.get'].safeParse({ ...view, pairing: null, state: 'failed', failure: 'TELEGRAM_CONFLICT' }).success).toBe(true);
    expect(telegramResponseSchemas['telegram.get'].safeParse({ ...view, tokenValue: '1:x' }).success).toBe(false);
    expect(telegramResponseSchemas['telegram.get'].safeParse({ ...view, chatIds: ['5'] }).success).toBe(false);
  });
});
