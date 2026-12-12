/**
 * P11-B9: the window's copy of Majarra's own browser. A view opens on first bot use and sits
 * where the renderer places it; the person's keys and clicks reach the page only while they hold control;
 * close ends the page and the next bot use opens a fresh one; the IPC handlers pass control only.
 */
import { BrowserRefusedError } from '@majarra/core';
import { describe, expect, it } from 'vitest';
import { BrowserHost, type BotViewLike } from '../src/bot-browser-host.js';
import { createDefaultHandlers } from '../src/handlers.js';

function fakeView() {
  const calls: string[] = [];
  let here = '';
  let destroyed = false;
  let input: ((e: { preventDefault(): void }) => void) | undefined;
  let mouse: ((e: { preventDefault(): void }) => void) | undefined;
  const view: BotViewLike = {
    webContents: {
      on: ((event: string, listener: (e: { preventDefault(): void }) => void) => {
        if (event === 'before-input-event') input = listener;
        if (event === 'before-mouse-event') mouse = listener;
      }) as BotViewLike['webContents']['on'],
      setWindowOpenHandler: () => undefined,
      loadURL: async (u) => {
        here = u;
      },
      getURL: () => here,
      executeJavaScriptInIsolatedWorld: async () => true,
      insertText: async () => undefined,
      close: () => {
        destroyed = true;
      },
      isDestroyed: () => destroyed,
    },
    setBounds: (b) => calls.push(`bounds ${b.x},${b.y},${b.width},${b.height}`),
    setVisible: (v) => calls.push(`visible ${v}`),
  };
  const keyBlocked = (): boolean => {
    let blocked = false;
    input?.({ preventDefault: () => (blocked = true) });
    return blocked;
  };
  const mouseBlocked = (): boolean => {
    let blocked = false;
    mouse?.({ preventDefault: () => (blocked = true) });
    return blocked;
  };
  return { view, calls, keyBlocked, mouseBlocked };
}

function host() {
  const views: ReturnType<typeof fakeView>[] = [];
  const attached: string[] = [];
  const h = new BrowserHost({
    createView: () => {
      const v = fakeView();
      views.push(v);
      return v.view;
    },
    attach: () => attached.push('attach'),
    detach: () => attached.push('detach'),
  });
  return { h, views, attached };
}

describe('BrowserHost', () => {
  it('is closed until a bot first uses it', () => {
    const { h, views } = host();
    expect(h.state()).toEqual({ open: false, url: '', control: 'stopped', step: null });
    expect(h.takeControl()).toEqual({ open: false, url: '', control: 'stopped', step: null });
    expect(h.place({ visible: true, x: 0, y: 0, width: 10, height: 10 })).toBe(false);
    expect(views).toHaveLength(0);
  });

  it('opens a view in the window on first use, in the remembered place', async () => {
    const { h, views, attached } = host();
    h.place({ visible: true, x: 10, y: 50, width: 800, height: 600 });
    const b = h.browser();
    expect(h.browser()).toBe(b);
    expect(views).toHaveLength(1);
    expect(attached).toEqual(['attach']);
    expect(views[0]?.calls).toEqual(['bounds 10,50,800,600', 'visible true']);
    await b.open('https://example.com/');
    expect(h.state()).toEqual({ open: true, url: 'https://example.com/', control: 'bot', step: null });
  });

  it('hides the view when placed hidden or with no size', () => {
    const { h, views } = host();
    h.browser();
    expect(h.place({ visible: false, x: 0, y: 0, width: 800, height: 600 })).toBe(true);
    h.place({ visible: true, x: 0, y: 0, width: 0, height: 600 });
    expect(views[0]?.calls.slice(-2)).toEqual(['visible false', 'visible false']);
  });

  it('blocks the person\'s keys while a bot has control, and lets them through while they hold it', async () => {
    const { h, views } = host();
    const b = h.browser();
    await b.open('https://example.com/');
    expect(views[0]?.keyBlocked()).toBe(true);
    expect(views[0]?.mouseBlocked()).toBe(true);
    expect(h.takeControl().control).toBe('person');
    expect(h.state().step).toBe('You took control');
    expect(views[0]?.keyBlocked()).toBe(false);
    expect(views[0]?.mouseBlocked()).toBe(false);
    await expect(b.click('#go')).rejects.toBeInstanceOf(BrowserRefusedError);
    expect(h.handBack()).toMatchObject({ control: 'bot', step: null });
    expect(views[0]?.keyBlocked()).toBe(true);
    expect(views[0]?.mouseBlocked()).toBe(true);
    await b.click('#go');
  });

  it('close ends the page, takes the view out, and the next use opens a fresh one', async () => {
    const { h, views, attached } = host();
    const first = h.browser();
    await first.open('https://example.com/');
    expect(await h.close()).toEqual({ open: false, url: '', control: 'stopped', step: null });
    expect(views[0]?.view.webContents.isDestroyed()).toBe(true);
    expect(attached).toEqual(['attach', 'detach']);
    expect(first.control).toBe('stopped');
    await h.close();
    const second = h.browser();
    expect(second).not.toBe(first);
    expect(views).toHaveLength(2);
  });

  it('a bot that stopped its own browser gets a fresh one', async () => {
    const { h, views } = host();
    const b = h.browser();
    await b.stop();
    expect(h.state().open).toBe(false);
    expect(h.browser()).not.toBe(b);
    expect(views).toHaveLength(2);
  });
});

describe('browser IPC handlers', () => {
  it('answer NOT_IMPLEMENTED without a browser', async () => {
    const handlers = createDefaultHandlers({ appVersion: '0.0.0' });
    await expect(handlers['browser.get']({})).rejects.toThrow();
  });

  it('pass control to and from the person and place the view', async () => {
    const { h } = host();
    const handlers = createDefaultHandlers({ appVersion: '0.0.0', browser: h });
    await h.browser().open('https://example.com/');
    expect(await handlers['browser.get']({})).toMatchObject({ open: true, control: 'bot' });
    expect(await handlers['browser.takeControl']({})).toMatchObject({ control: 'person' });
    expect(await handlers['browser.handBack']({})).toMatchObject({ control: 'bot' });
    expect(await handlers['browser.place']({ visible: true, x: 0, y: 0, width: 5, height: 5 })).toEqual({ placed: true });
    expect(await handlers['browser.close']({})).toMatchObject({ open: false });
  });

  it('keeps the page to go back to after a close, hands it over once, and the kill switch forgets it (P12-C4)', async () => {
    const { h } = host();
    await h.browser().open('https://shop.example/checkout?item=4&token=abc');
    await h.close();
    expect(h.takeLastPage()).toEqual({ url: 'https://shop.example/checkout?item=4', fields: [] });
    expect(h.takeLastPage()).toBeNull();

    await h.browser().open('https://shop.example/cart');
    await h.close({ forget: true });
    expect(h.takeLastPage()).toBeNull();
  });
});
