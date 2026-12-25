import { describe, expect, it, vi } from 'vitest';
import { MAX_CLIPBOARD_TEXT } from '@majarra/shared';
import { registerClipboardHandler } from '../src/clipboard.js';

type Listener = (event: { trusted: boolean }, payload: unknown) => Promise<unknown>;

function setup(writeText: (text: string) => void = vi.fn()) {
  const handlers = new Map<string, Listener>();
  const ipcMain = { handle: (channel: string, listener: Listener) => void handlers.set(channel, listener) };
  registerClipboardHandler(ipcMain, writeText, (e) => e.trusted);
  const call = (event: { trusted: boolean }, payload: unknown): Promise<unknown> => {
    const listener = handlers.get('clipboard.writeText');
    if (!listener) throw new Error('not registered');
    return listener(event, payload);
  };
  return { handlers, writeText, call };
}

describe('registerClipboardHandler', () => {
  it('registers only clipboard.writeText', () => {
    expect([...setup().handlers.keys()]).toEqual(['clipboard.writeText']);
  });

  it('writes plain text for the app window', async () => {
    const writeText = vi.fn();
    const { call } = setup(writeText);
    await expect(call({ trusted: true }, { text: 'claude login' })).resolves.toEqual({
      ok: true,
      data: { copied: true },
    });
    expect(writeText).toHaveBeenCalledWith('claude login');
  });

  it('refuses an untrusted sender without touching the clipboard', async () => {
    const writeText = vi.fn();
    const { call } = setup(writeText);
    await expect(call({ trusted: false }, { text: 'a' })).resolves.toMatchObject({
      ok: false,
      error: { code: 'FORBIDDEN_SENDER' },
    });
    expect(writeText).not.toHaveBeenCalled();
  });

  it('refuses invalid payloads without touching the clipboard', async () => {
    const writeText = vi.fn();
    const { call } = setup(writeText);
    for (const payload of [{ text: '' }, { text: 'x'.repeat(MAX_CLIPBOARD_TEXT + 1) }, { text: 1 }, 'a']) {
      await expect(call({ trusted: true }, payload)).resolves.toMatchObject({
        ok: false,
        error: { code: 'INVALID_PAYLOAD' },
      });
    }
    expect(writeText).not.toHaveBeenCalled();
  });

  it('answers INTERNAL when the clipboard write throws, without its message', async () => {
    const { call } = setup(() => {
      throw new Error('C:\\Users\\secret path');
    });
    const r = await call({ trusted: true }, { text: 'a' });
    expect(r).toEqual({ ok: false, error: { code: 'INTERNAL', message: 'Request failed' } });
  });
});
