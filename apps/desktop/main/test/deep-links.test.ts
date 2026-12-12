import { describe, expect, it, vi } from 'vitest';
import { DeepLinkInbox, findDeepLink } from '../src/deep-links.js';

const BOT = '11111111-2222-4333-8444-555555555555';
const CHAT = 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee';

function target() {
  return { isDestroyed: vi.fn(() => false), send: vi.fn() };
}

describe('findDeepLink (P12-I5)', () => {
  it('finds the link among the command line arguments', () => {
    expect(findDeepLink(['C:\\Majarra\\Majarra.exe', `majarra://bot/${BOT}`])).toEqual({ kind: 'bot', botId: BOT });
    expect(findDeepLink(['electron', '.', '--flag', `MAJARRA://chat/${CHAT}/`])).toEqual({ kind: 'chat', threadId: CHAT });
  });

  it('ignores flags, paths and links it cannot read', () => {
    expect(findDeepLink(['Majarra.exe'])).toBeNull();
    expect(findDeepLink(['Majarra.exe', '--inspect=9229', `--x=majarra://bot/${BOT}`])).toBeNull();
    expect(findDeepLink(['Majarra.exe', 'majarra://run/now'])).toBeNull();
    expect(findDeepLink(['Majarra.exe', `https://bot/${BOT}`])).toBeNull();
  });

  it('takes the last readable link when there are several', () => {
    expect(findDeepLink([`majarra://bot/${BOT}`, `majarra://job/${CHAT}`, 'majarra://nope'])).toEqual({ kind: 'job', threadId: CHAT });
  });
});

describe('DeepLinkInbox (P12-I5)', () => {
  it('keeps a link until the window asks, then hands it over once', () => {
    const win = target();
    const inbox = new DeepLinkInbox(() => win);
    inbox.receive({ kind: 'new', text: 'hi' });
    expect(win.send).not.toHaveBeenCalled();
    expect(inbox.take()).toEqual({ kind: 'new', text: 'hi' });
    expect(inbox.take()).toBeNull();
  });

  it('keeps only the newest link while the window loads', () => {
    const inbox = new DeepLinkInbox(() => target());
    inbox.receive({ kind: 'bot', botId: BOT });
    inbox.receive({ kind: 'chat', threadId: CHAT });
    expect(inbox.take()).toEqual({ kind: 'chat', threadId: CHAT });
  });

  it('pushes straight to a listening window, and waits again after a reload', () => {
    const win = target();
    const inbox = new DeepLinkInbox(() => win);
    expect(inbox.take()).toBeNull();
    inbox.receive({ kind: 'bot', botId: BOT });
    expect(win.send).toHaveBeenCalledWith('deepLink.open', { kind: 'bot', botId: BOT });
    inbox.reset();
    inbox.receive({ kind: 'job', threadId: CHAT });
    expect(win.send).toHaveBeenCalledTimes(1);
    expect(inbox.take()).toEqual({ kind: 'job', threadId: CHAT });
  });

  it('keeps the link when the window is gone or the send throws', () => {
    let win: ReturnType<typeof target> | null = null;
    const inbox = new DeepLinkInbox(() => win);
    inbox.take();
    inbox.receive({ kind: 'new' });
    win = target();
    win.send.mockImplementation(() => {
      throw new Error('gone');
    });
    inbox.receive({ kind: 'new', botId: BOT });
    expect(inbox.take()).toEqual({ kind: 'new', botId: BOT });
  });

  it('drops anything that is not a link', () => {
    const win = target();
    const inbox = new DeepLinkInbox(() => win);
    inbox.take();
    inbox.receive({ kind: 'run', botId: BOT } as never);
    inbox.receive({ kind: 'new', text: 'x', send: true } as never);
    expect(win.send).not.toHaveBeenCalled();
    expect(inbox.take()).toBeNull();
  });
});
