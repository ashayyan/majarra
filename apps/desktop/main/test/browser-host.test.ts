/**
 * P11-B9: every bot has a browser of its own. A bot's first tab opens on first use in the bot's own
 * partition and sits where the renderer places it; only the browser of the bot on show is drawn,
 * and only its active tab; the person's keys and clicks reach the page only while they hold
 * control, and so do back, forward, an address, paste and tab steps; closing ends the pages, a
 * clear forgets the partition, and deleting a bot clears its browser.
 */
import { BOT_PARTITION, BotBrowser, BrowserRefusedError, BROWSER_TABS_MAX, BrowserTools, BROWSER_TOOL_PREFIX } from '@majarra/core';
import { describe, expect, it, vi } from 'vitest';
import { BotBrowsers, BrowserHost, type BotViewLike } from '../src/bot-browser-host.js';
import { createDefaultHandlers } from '../src/handlers.js';

const A = '0b5f3a52-6f0e-4b5c-9a7e-1c2d3e4f5a6b';
const B = '9c1d2e3f-4a5b-4c6d-8e7f-a1b2c3d4e5f6';

function fakeView(partition: string) {
  const calls: string[] = [];
  const history: string[] = [];
  let at = -1;
  let destroyed = false;
  let input: ((e: { preventDefault(): void }) => void) | undefined;
  let mouse: ((e: { preventDefault(): void }) => void) | undefined;
  const here = () => history[at] ?? '';
  const view: BotViewLike = {
    webContents: {
      on: ((event: string, listener: (e: { preventDefault(): void }) => void) => {
        if (event === 'before-input-event') input = listener;
        if (event === 'before-mouse-event') mouse = listener;
      }) as BotViewLike['webContents']['on'],
      setWindowOpenHandler: () => undefined,
      loadURL: async (u) => {
        history.splice(at + 1);
        history.push(u);
        at = history.length - 1;
      },
      getURL: () => here(),
      getTitle: () => (here() === '' || here() === 'about:blank' ? '' : `Title of ${here()}`),
      navigationHistory: {
        canGoBack: () => at > 0,
        canGoForward: () => at < history.length - 1,
        goBack: () => {
          at -= 1;
        },
        goForward: () => {
          at += 1;
        },
      },
      reload: () => calls.push('reload'),
      paste: () => calls.push('paste'),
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
  const blocked = (listener: typeof input): boolean => {
    let yes = false;
    listener?.({ preventDefault: () => (yes = true) });
    return yes;
  };
  const shown = () => calls.filter((c) => c.startsWith('visible')).at(-1) === 'visible true';
  return { view, partition, calls, shown, keyBlocked: () => blocked(input), mouseBlocked: () => blocked(mouse) };
}

type FakeView = ReturnType<typeof fakeView>;

function browsers() {
  const views: FakeView[] = [];
  const attached: string[] = [];
  const prepared: string[] = [];
  const cleared: string[] = [];
  const all = new BotBrowsers({
    createView: (partition) => {
      const v = fakeView(partition);
      views.push(v);
      return v.view;
    },
    attach: () => attached.push('attach'),
    detach: () => attached.push('detach'),
    prepare: (partition) => prepared.push(partition),
    clearData: async (partition) => {
      cleared.push(partition);
    },
  });
  return { all, views, attached, prepared, cleared };
}

function host(botId: string | null = A) {
  const views: FakeView[] = [];
  const attached: string[] = [];
  const h = new BrowserHost({
    createView: (partition) => {
      const v = fakeView(partition);
      views.push(v);
      return v.view;
    },
    attach: () => attached.push('attach'),
    detach: () => attached.push('detach'),
    botId,
  });
  return { h, views, attached };
}

describe('BrowserHost (one bot)', () => {
  it('is closed until the bot first uses it', () => {
    const { h, views } = host();
    expect(h.state()).toMatchObject({ open: false, url: '', control: 'stopped', step: null, botId: A, tabs: [] });
    expect(h.takeControl()).toMatchObject({ open: false, control: 'stopped' });
    expect(h.place({ visible: true, x: 0, y: 0, width: 10, height: 10 })).toBe(false);
    expect(views).toHaveLength(0);
  });

  it("opens its first tab in the bot's own partition, in the remembered place", async () => {
    const { h, views, attached } = host();
    h.place({ visible: true, x: 10, y: 50, width: 800, height: 600 });
    const b = h.browser();
    expect(h.browser()).toBe(b);
    expect(views).toHaveLength(1);
    expect(views[0]?.partition).toBe(`persist:bot-${A}`);
    expect(attached).toEqual(['attach']);
    expect(views[0]?.calls).toEqual(['bounds 10,50,800,600', 'visible true']);
    await b.open('https://example.com/');
    expect(h.state()).toMatchObject({
      open: true,
      url: 'https://example.com/',
      control: 'bot',
      title: 'Title of https://example.com/',
      tabs: [{ url: 'https://example.com/', active: true }],
    });
  });

  it('uses the shared partition for chats with no bot', () => {
    const { h, views } = host(null);
    h.browser();
    expect(views[0]?.partition).toBe(BOT_PARTITION);
    expect(h.state().botId).toBeNull();
  });

  it('hides the view when placed hidden or with no size', () => {
    const { h, views } = host();
    h.browser();
    expect(h.place({ visible: false, x: 0, y: 0, width: 800, height: 600 })).toBe(true);
    h.place({ visible: true, x: 0, y: 0, width: 0, height: 600 });
    expect(views[0]?.calls.slice(-2)).toEqual(['visible false', 'visible false']);
  });

  it("blocks the person's keys while the bot drives, and lets them through while they hold control", async () => {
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

  it('close ends every tab, takes the views out, and the next use opens a fresh one', async () => {
    const { h, views, attached } = host();
    const first = h.browser();
    await first.open('https://example.com/');
    await first.newTab('https://example.org/');
    expect((await h.close()).open).toBe(false);
    expect(views.every((v) => v.view.webContents.isDestroyed())).toBe(true);
    expect(attached).toEqual(['attach', 'attach', 'detach', 'detach']);
    expect(first.control).toBe('stopped');
    await h.close();
    const second = h.browser();
    expect(second).not.toBe(first);
    expect(views).toHaveLength(3);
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

describe('a bot browser\'s tabs', () => {
  it('draws only the active tab, and the bot acts on it', async () => {
    const { h, views } = host();
    h.place({ visible: true, x: 0, y: 0, width: 800, height: 600 });
    const b = h.browser();
    await b.open('https://one.example/');
    await b.newTab('https://two.example/');
    expect(views[0]?.shown()).toBe(false);
    expect(views[1]?.shown()).toBe(true);
    expect(b.url).toBe('https://two.example/');
    const [first] = b.tabs();
    b.switchTab(first?.id ?? 0);
    expect(views[0]?.shown()).toBe(true);
    expect(views[1]?.shown()).toBe(false);
    expect(b.url).toBe('https://one.example/');
  });

  it(`keeps at most ${BROWSER_TABS_MAX} tabs, for the bot and the person alike`, async () => {
    const { h } = host();
    const b = h.browser();
    for (let i = 1; i < BROWSER_TABS_MAX; i += 1) await b.newTab(`https://site${i}.example/`);
    expect(h.state().tabs).toHaveLength(BROWSER_TABS_MAX);
    await expect(b.newTab('https://more.example/')).rejects.toMatchObject({ refusal: { reason: 'tab-limit' } });
    h.takeControl();
    expect(await h.act('newTab')).toEqual({ done: false, problem: 'tab-limit' });
    expect(h.state().tabs).toHaveLength(BROWSER_TABS_MAX);
  });

  it('closing the last tab leaves it blank, so the browser stays open', async () => {
    const { h, views } = host();
    const b = h.browser();
    await b.open('https://one.example/');
    const [only] = b.tabs();
    await b.closeTab(only?.id ?? 0);
    expect(h.state()).toMatchObject({ open: true, url: 'about:blank' });
    expect(views[0]?.view.webContents.isDestroyed()).toBe(false);
  });

  it('tab ids are unique across bots', async () => {
    const { all } = browsers();
    await all.browser(A).open('https://a.example/');
    await all.browser(B).open('https://b.example/');
    const ids = [...all.state(A).tabs, ...all.state(B).tabs].map((t) => t.id);
    expect(new Set(ids).size).toBe(2);
  });
});

describe("the person's steps while they hold control", () => {
  it('are refused while the bot drives, and with no browser open', async () => {
    const { h } = host();
    expect(await h.act('reload')).toEqual({ done: false, problem: 'closed' });
    await h.browser().open('https://one.example/');
    for (const action of ['back', 'forward', 'reload', 'paste', 'newTab'] as const) {
      expect(await h.act(action)).toEqual({ done: false, problem: 'not-in-control' });
    }
    expect(await h.act('go', { url: 'https://two.example/' })).toEqual({ done: false, problem: 'not-in-control' });
    expect(h.state().url).toBe('https://one.example/');
  });

  it('go back and forward, reload and paste in the active tab', async () => {
    const { h, views } = host();
    const b = h.browser();
    await b.open('https://one.example/');
    await b.open('https://two.example/');
    h.takeControl();
    expect(h.state().canGoBack).toBe(true);
    expect(await h.act('back')).toEqual({ done: true, problem: null });
    expect(h.state()).toMatchObject({ url: 'https://one.example/', canGoForward: true });
    await h.act('forward');
    expect(h.state().url).toBe('https://two.example/');
    await h.act('reload');
    await h.act('paste');
    expect(views[0]?.calls).toContain('reload');
    expect(views[0]?.calls).toContain('paste');
  });

  it('open only an address the bots may open', async () => {
    const { h } = host();
    await h.browser().open('https://one.example/');
    h.takeControl();
    for (const bad of ['http://plain.example/', 'https://127.0.0.1/', 'file:///etc/passwd', 'https://user@site.example/']) {
      expect(await h.act('go', { url: bad })).toEqual({ done: false, problem: 'address' });
      expect(await h.act('newTab', { url: bad })).toEqual({ done: false, problem: 'address' });
    }
    expect(await h.act('go', { url: 'https://two.example/' })).toEqual({ done: true, problem: null });
    await Promise.resolve();
    expect(h.state().url).toBe('https://two.example/');
  });

  it('open, switch and close tabs; the bot is told on hand-back where it was left', async () => {
    const { h } = host();
    const b = h.browser();
    await b.open('https://one.example/');
    h.takeControl('Sign in');
    expect(await h.act('newTab', { url: 'https://two.example/account' })).toEqual({ done: true, problem: null });
    await Promise.resolve();
    const [first, second] = h.state().tabs;
    expect(second?.active).toBe(true);
    expect(await h.act('switchTab', { tabId: 999 })).toEqual({ done: false, problem: 'unknown-tab' });
    expect(await h.act('closeTab', { tabId: first?.id ?? 0 })).toEqual({ done: true, problem: null });
    expect(h.state().tabs).toHaveLength(1);
    h.handBack();
    // The bot's next step starts with what the person changed.
    const tools = new BrowserTools({ browser: () => b });
    const r = await tools.call(`${BROWSER_TOOL_PREFIX}where`, {});
    expect(r.text).toContain('While they had it the page changed from https://one.example/.');
    expect(r.text).toContain('The page open now is https://two.example/account');
  });
});

describe('BotBrowsers: a browser per bot', () => {
  it('gives each bot its own partition, made safe once before its first page', async () => {
    const { all, views, prepared } = browsers();
    await all.browser(A).open('https://a.example/');
    await all.browser(B).open('https://b.example/');
    await all.browser(A).newTab('https://a2.example/');
    await all.browser(null).open('https://shared.example/');
    expect(views.map((v) => v.partition)).toEqual([`persist:bot-${A}`, `persist:bot-${B}`, `persist:bot-${A}`, BOT_PARTITION]);
    expect(prepared).toEqual([`persist:bot-${A}`, `persist:bot-${B}`, BOT_PARTITION]);
    expect(all.browser(A)).not.toBe(all.browser(B));
    expect(all.state(A).url).toBe('https://a2.example/');
    expect(all.state(B).url).toBe('https://b.example/');
  });

  it('refuses anything that is not a bot id', () => {
    const { all } = browsers();
    expect(() => all.browser('../majarra')).toThrow();
    expect(() => all.place('persist:majarra-bots', { visible: true, x: 0, y: 0, width: 1, height: 1 })).toThrow();
    expect(all.state('nope')).toMatchObject({ open: false });
  });

  it("passes control per bot: the person holds A's browser while B drives on", async () => {
    const { all } = browsers();
    const a = all.browser(A);
    const b = all.browser(B);
    await a.open('https://a.example/');
    await b.open('https://b.example/');
    expect(all.takeControl(A).control).toBe('person');
    expect(all.state(B).control).toBe('bot');
    await expect(a.click('#x')).rejects.toMatchObject({ refusal: { reason: 'person-in-control' } });
    await b.click('#x');
    expect(all.handBack(A).control).toBe('bot');
  });

  it("shows only the placed bot's browser; hiding keeps every tab alive", async () => {
    const { all, views } = browsers();
    await all.browser(A).open('https://a.example/');
    await all.browser(B).open('https://b.example/');
    const place = { visible: true, x: 0, y: 40, width: 800, height: 600 };
    expect(all.place(A, place)).toBe(true);
    expect(views[0]?.shown()).toBe(true);
    expect(views[1]?.shown()).toBe(false);
    expect(all.shownBot()).toBe(A);
    all.place(B, place);
    expect(views[0]?.shown()).toBe(false);
    expect(views[1]?.shown()).toBe(true);
    // Hiding A (no longer on show) changes nothing; hiding B hides it, and nothing closes.
    all.place(A, { ...place, visible: false });
    expect(views[1]?.shown()).toBe(true);
    all.place(B, { ...place, visible: false });
    expect(views[1]?.shown()).toBe(false);
    expect(views.some((v) => v.view.webContents.isDestroyed())).toBe(false);
    expect(all.state(A).open).toBe(true);
    expect(all.state(B).open).toBe(true);
  });

  it('a bot opened later lands hidden unless it is the one on show', async () => {
    const { all, views } = browsers();
    all.place(A, { visible: true, x: 0, y: 0, width: 800, height: 600 });
    all.browser(B);
    all.browser(A);
    expect(views[0]?.shown()).toBe(false);
    expect(views[1]?.shown()).toBe(true);
  });

  it("clear closes the bot's pages and forgets its partition; the others stay", async () => {
    const { all, views, cleared } = browsers();
    await all.browser(A).open('https://a.example/');
    await all.browser(B).open('https://b.example/');
    expect((await all.clear(A)).open).toBe(false);
    expect(cleared).toEqual([`persist:bot-${A}`]);
    expect(views[0]?.view.webContents.isDestroyed()).toBe(true);
    expect(all.state(B).open).toBe(true);
    expect(all.takeLastPage(A)).toBeNull();
  });

  it('the kill switch closes every bot\'s pages and forgets where they were', async () => {
    const { all, views } = browsers();
    await all.browser(A).open('https://a.example/');
    await all.browser(B).open('https://b.example/');
    await all.closeAll({ forget: true });
    expect(views.every((v) => v.view.webContents.isDestroyed())).toBe(true);
    expect(all.takeLastPage(A)).toBeNull();
    expect(all.takeLastPage(B)).toBeNull();
  });

  it('keeps each bot\'s page to go back to after a close (P12-C4)', async () => {
    const { all } = browsers();
    await all.browser(A).open('https://shop.example/checkout?item=4&token=abc');
    await all.close(A);
    expect(all.takeLastPage(B)).toBeNull();
    expect(all.takeLastPage(A)).toEqual({ url: 'https://shop.example/checkout?item=4', fields: [] });
    expect(all.takeLastPage(A)).toBeNull();
  });
});

describe('browser IPC handlers', () => {
  it('answer NOT_IMPLEMENTED without a browser', async () => {
    const handlers = createDefaultHandlers({ appVersion: '0.0.0' });
    await expect(handlers['browser.get']({})).rejects.toThrow();
    await expect(handlers['browser.act']({ action: 'back' })).rejects.toThrow();
  });

  it("reach the named bot's browser, or the shared one without a bot", async () => {
    const { all } = browsers();
    const handlers = createDefaultHandlers({ appVersion: '0.0.0', browser: all });
    await all.browser(A).open('https://a.example/');
    expect(await handlers['browser.get']({ botId: A })).toMatchObject({ open: true, control: 'bot', botId: A });
    expect(await handlers['browser.get']({})).toMatchObject({ open: false, botId: null });
    expect(await handlers['browser.takeControl']({ botId: A })).toMatchObject({ control: 'person' });
    expect(await handlers['browser.act']({ botId: A, action: 'go', url: 'https://a.example/next' })).toMatchObject({ done: true, problem: null });
    expect(await handlers['browser.act']({ botId: A, action: 'go', url: 'http://a.example/' })).toMatchObject({ done: false, problem: 'address' });
    expect(await handlers['browser.handBack']({ botId: A })).toMatchObject({ control: 'bot' });
    expect(await handlers['browser.act']({ botId: A, action: 'reload' })).toMatchObject({ done: false, problem: 'not-in-control' });
    expect(await handlers['browser.place']({ botId: A, visible: true, x: 0, y: 0, width: 5, height: 5 })).toEqual({ placed: true });
    expect(await handlers['browser.close']({ botId: A })).toMatchObject({ open: false });
    expect(await handlers['browser.clear']({ botId: A })).toMatchObject({ open: false });
  });

  it("deleting a bot clears its browser", async () => {
    const { all, cleared } = browsers();
    await all.browser(A).open('https://a.example/');
    const bots = {
      list: () => [],
      get: () => null,
      create: vi.fn(),
      update: vi.fn(),
      delete: vi.fn(() => ({ archived: false })),
    };
    const handlers = createDefaultHandlers({ appVersion: '0.0.0', browser: all, bots: bots as never });
    expect(await handlers['bot.delete']({ botId: A })).toEqual({ deleted: true, archived: false });
    expect(cleared).toEqual([`persist:bot-${A}`]);
    expect(all.state(A).open).toBe(false);
  });
});

describe('BotBrowser over a bot browser', () => {
  it('is the core class', () => {
    const { h } = host();
    expect(h.browser()).toBeInstanceOf(BotBrowser);
  });
});

describe('a page that waits for the person', () => {
  it('opens in their hands, in a tab of its own when the bot has a page open', async () => {
    const { all, views } = browsers();
    await expect(all.openForPerson(A, 'https://bank.example/login')).resolves.toBe(true);
    expect(views).toHaveLength(1);
    expect(all.state(A)).toMatchObject({ open: true, control: 'person', url: 'https://bank.example/login' });
    all.handBack(A);
    await expect(all.openForPerson(A, 'https://shop.example/')).resolves.toBe(true);
    expect(all.state(A).tabs.map((t) => t.url)).toEqual(['https://bank.example/login', 'https://shop.example/']);
    expect(all.state(A).control).toBe('person');
  });

  it('is not opened when a bot may not open its address', async () => {
    const { all, views } = browsers();
    await expect(all.openForPerson(A, 'file:///etc/passwd')).resolves.toBe(false);
    expect(views).toHaveLength(0);
  });
});
