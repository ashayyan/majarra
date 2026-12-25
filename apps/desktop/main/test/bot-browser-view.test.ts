/**
 * P11-B9: the desktop side of Majarra's own browser. The bots' partition shares nothing with the
 * app, refuses permissions and downloads, sends requests only to public https addresses, opens no
 * windows, and the driver hands the core browser only short, known field facts.
 */
import { BOT_PARTITION, BotBrowser, BrowserRefusedError } from '@majarra/core';
import { describe, expect, it } from 'vitest';
import {
  BOT_TARGET_MAX,
  BOT_VIEW_PREFERENCES,
  BOT_WORLD_ID,
  botRequestAllowed,
  botViewPreferences,
  type BotContentsLike,
  type BotSessionLike,
  ElectronBotDriver,
  guardBotContents,
  hardenBotSession,
} from '../src/bot-browser-view.js';
import { buildWindowOptions } from '../src/security.js';

function fakeSession() {
  const s = {
    permission: undefined as undefined | ((wc: unknown, p: string, cb: (ok: boolean) => void) => void),
    check: undefined as undefined | (() => boolean),
    download: undefined as undefined | ((e: { preventDefault(): void }, item: { cancel(): void }) => void),
    request: undefined as undefined | ((d: { url: string }, cb: (r: { cancel: boolean }) => void) => void),
    filter: undefined as undefined | { urls: string[] },
  };
  const like: BotSessionLike = {
    setPermissionRequestHandler: (h) => (s.permission = h),
    setPermissionCheckHandler: (h) => (s.check = h),
    on: (_e, l) => (s.download = l),
    webRequest: {
      onBeforeRequest: (f, l) => {
        s.filter = f;
        s.request = l;
      },
    },
  };
  return { s, like };
}

function fakeContents(answers: unknown[] = []) {
  const listeners = new Map<string, (e: { preventDefault(): void; url?: string }, url?: string) => void>();
  const calls: string[] = [];
  let here = '';
  let destroyed = false;
  let openHandler: ((d: { url: string }) => { action: 'deny' }) | undefined;
  const contents: BotContentsLike = {
    on: (e, l) => void listeners.set(e, l),
    setWindowOpenHandler: (h) => (openHandler = h),
    loadURL: async (u) => {
      calls.push(`load ${u}`);
      here = u;
    },
    getURL: () => here,
    executeJavaScriptInIsolatedWorld: async (world, scripts) => {
      calls.push(`js@${world}`);
      calls.push(scripts[0]?.code ?? '');
      return answers.shift();
    },
    insertText: async (t) => void calls.push(`insert ${t}`),
    close: () => {
      destroyed = true;
      calls.push('close');
    },
    isDestroyed: () => destroyed,
  };
  return { contents, calls, listeners, openHandler: () => openHandler };
}

function navigate(listener: ((e: { preventDefault(): void }, url?: string) => void) | undefined, url: string): boolean {
  let prevented = false;
  listener?.({ preventDefault: () => (prevented = true) }, url);
  return prevented;
}

describe("a bot's own view preferences", () => {
  it('keep every lockdown and change only the partition, to a bot partition', () => {
    const own = botViewPreferences('persist:bot-0b5f3a52-6f0e-4b5c-9a7e-1c2d3e4f5a6b');
    expect(own).toEqual({ ...BOT_VIEW_PREFERENCES, partition: 'persist:bot-0b5f3a52-6f0e-4b5c-9a7e-1c2d3e4f5a6b' });
    expect(botViewPreferences(BOT_PARTITION).partition).toBe(BOT_PARTITION);
    for (const bad of ['', 'persist:majarra-print', 'persist:bot-x', 'bot-0b5f3a52-6f0e-4b5c-9a7e-1c2d3e4f5a6b']) {
      expect(() => botViewPreferences(bad)).toThrow();
    }
  });
});

describe('bot view preferences', () => {
  it('uses the bots partition, no preload, and the same lockdown as the app window', () => {
    expect(BOT_VIEW_PREFERENCES.partition).toBe(BOT_PARTITION);
    expect(BOT_VIEW_PREFERENCES).not.toHaveProperty('preload');
    const app = buildWindowOptions('/abs/preload.js').webPreferences ?? {};
    expect(app.partition).toBeUndefined();
    for (const key of ['sandbox', 'contextIsolation', 'webSecurity'] as const) expect(BOT_VIEW_PREFERENCES[key]).toBe(true);
    for (const key of ['nodeIntegration', 'webviewTag', 'allowRunningInsecureContent'] as const) {
      expect(BOT_VIEW_PREFERENCES[key]).toBe(false);
    }
    expect(Object.isFrozen(BOT_VIEW_PREFERENCES)).toBe(true);
  });
});

describe('hardenBotSession', () => {
  it('refuses permissions and downloads, and filters every request', () => {
    const { s, like } = fakeSession();
    hardenBotSession(like);
    let granted: boolean | undefined;
    s.permission?.(null, 'media', (ok) => (granted = ok));
    expect(granted).toBe(false);
    expect(s.check?.()).toBe(false);
    let cancelled = false;
    let prevented = false;
    s.download?.({ preventDefault: () => (prevented = true) }, { cancel: () => (cancelled = true) });
    expect(cancelled && prevented).toBe(true);
    expect(s.filter).toEqual({ urls: ['<all_urls>'] });
    const cancel = (url: string): boolean | undefined => {
      let out: boolean | undefined;
      s.request?.({ url }, (r) => (out = r.cancel));
      return out;
    };
    expect(cancel('https://example.com/app.js')).toBe(false);
    expect(cancel('http://example.com/app.js')).toBe(true);
    expect(cancel('https://192.168.0.1/admin')).toBe(true);
    expect(cancel('https://169.254.169.254/latest/meta-data')).toBe(true);
    expect(cancel('file:///C:/secrets.txt')).toBe(true);
  });

  it.each([
    ['https://example.com/', true],
    ['wss://chat.example.com/socket', true],
    ['data:image/png;base64,AAAA', true],
    ['blob:https://example.com/1234', true],
    ['ws://chat.example.com/socket', false],
    ['wss://localhost:8080/', false],
    ['app://majarra/index.html', false],
    ['chrome://settings', false],
    ['nonsense', false],
  ])('request %s allowed: %s', (url, ok) => {
    expect(botRequestAllowed(url)).toBe(ok);
  });
});

describe('guardBotContents', () => {
  it('blocks navigations and redirects that are not public https, and denies every window', () => {
    const { contents, listeners, openHandler } = fakeContents();
    guardBotContents(contents);
    for (const e of ['will-navigate', 'will-redirect', 'will-frame-navigate']) {
      expect(navigate(listeners.get(e), 'https://example.com/')).toBe(false);
      expect(navigate(listeners.get(e), 'about:blank')).toBe(false);
      expect(navigate(listeners.get(e), 'http://example.com/')).toBe(true);
      expect(navigate(listeners.get(e), 'https://10.1.1.1/')).toBe(true);
      expect(navigate(listeners.get(e), 'app://majarra/')).toBe(true);
    }
    expect(openHandler()?.({ url: 'https://example.com/' })).toEqual({ action: 'deny' });
  });

  it('reads the url from the event when Electron passes it there', () => {
    const { contents, listeners } = fakeContents();
    guardBotContents(contents);
    let prevented = false;
    listeners.get('will-frame-navigate')?.({ preventDefault: () => (prevented = true), url: 'https://localhost/' });
    expect(prevented).toBe(true);
  });
});

describe('ElectronBotDriver', () => {
  it('runs page code only in its own world, with the target as a JSON string', async () => {
    const { contents, calls } = fakeContents([{ type: 'text', name: 'q' }]);
    const driver = new ElectronBotDriver(contents);
    await driver.field('input[name="q"]\'); alert(1); //');
    expect(calls[0]).toBe(`js@${BOT_WORLD_ID}`);
    expect(calls[1]).toContain(JSON.stringify('input[name="q"]\'); alert(1); //'));
  });

  it('keeps only short strings under known keys from what the page answers', async () => {
    const long = 'x'.repeat(1000);
    const { contents } = fakeContents([{ type: 'password', label: long, extra: 'nope', name: 5 }, null, 'junk']);
    const driver = new ElectronBotDriver(contents);
    const f = await driver.field('#a');
    expect(f).toEqual({ type: 'password', label: 'x'.repeat(200) });
    expect(await driver.field('#b')).toBeNull();
    expect(await driver.field('#c')).toBeNull();
  });

  it('hands over a button only whole, and never one that says too much', async () => {
    const said = { label: 'Buy now', type: 'submit', action: 'https://shop.example/checkout', method: 'post', card: true };
    const { contents, calls } = fakeContents([{ ...said, extra: 'x', text: 'Lamp\nSAR 900\nSummary\nTotal\nSAR 900.00\nBuy now' }, { ...said, text: 5 }, null, { ...said, card: 'yes' }, { ...said, label: 'x'.repeat(1_001) }]);
    const driver = new ElectronBotDriver(contents);
    // Of the page only the lines that say something about money.
    expect(await driver.button('.btn')).toEqual({ ...said, totals: ['Total\nSAR 900.00'], others: [{ text: 'Lamp\nSAR 900', after: false }], unread: false });
    expect(await driver.button('.btn')).toEqual({ ...said, totals: null, others: [], unread: false });
    expect(calls[0]).toBe(`js@${BOT_WORLD_ID}`);
    for (let i = 0; i < 3; i++) expect(await driver.button('.btn')).toBeNull();
  });

  it('a page with too much text to be read has a mark of its own, which a running clock does not change', async () => {
    const at = (text: string) => ({ label: 'Pay now', type: 'button', action: '', method: '', card: false, text: `${text}\n${'x'.repeat(400_000)}`, rest: '' });
    const { contents } = fakeContents([at('Sum 900\nHeld for 09:59'), at('Sum 900\nHeld for 08:01'), at('Sum 1900\nHeld for 08:01')]);
    const driver = new ElectronBotDriver(contents);
    const [one, two, three] = [await driver.button('#go'), await driver.button('#go'), await driver.button('#go')];
    expect(one).toMatchObject({ totals: null, digest: expect.stringMatching(/^[\da-f]{64}$/) });
    expect(two?.digest).toBe(one?.digest);
    expect(three?.digest).not.toBe(one?.digest);
  });

  it('so has a page on which no total can be read, where a field may hold the sum', async () => {
    const at = (text: string) => ({ label: 'Place order', type: 'button', action: '', method: '', card: false, text, rest: '' });
    const { contents } = fakeContents([at('Your sum\n900'), at('Your sum\n1900'), at('Total: SAR 900.00')]);
    const driver = new ElectronBotDriver(contents);
    const [one, two, read] = [await driver.button('#go'), await driver.button('#go'), await driver.button('#go')];
    expect(one?.digest).toMatch(/^[\da-f]{64}$/);
    expect(two?.digest).not.toBe(one?.digest);
    expect(read?.digest).toBeUndefined();
  });

  it('clicks only what was looked at: a page that moved is read and judged anew, and given up when it goes on', async () => {
    const at = (text: string) => ({ label: 'Pay now', type: 'button', action: '', method: '', card: false, text, rest: '', unread: false });
    const fits = (now: { readonly totals?: readonly string[] | null } | null) => now?.totals?.[0] === 'Total: SAR 900.00';
    // It moved once between the look and the press, and then stood still.
    const once = fakeContents([at('Total: SAR 900.00'), false, at('Total: SAR 900.00'), true]);
    expect(await new ElectronBotDriver(once.contents).clickIf('#go', fits)).toBe(true);
    // The press holds the whole answer against the page, in one script with the click.
    expect(once.calls.at(-1)).toContain('el.click()');
    expect(once.calls.at(-1)).toContain('Total: SAR 900.00');
    const other = fakeContents([at('Total: SAR 1,900.00'), true]);
    expect(await new ElectronBotDriver(other.contents).clickIf('#go', fits)).toBe(false);
    expect(other.calls.filter((c) => c.includes('el.click()'))).toEqual([]);
    const restless = fakeContents(Array.from({ length: 40 }, (_, i) => (i % 2 === 0 ? at('Total: SAR 900.00') : false)));
    expect(await new ElectronBotDriver(restless.contents).clickIf('#go', fits)).toBe(false);
    expect(restless.calls.length).toBeLessThan(30);
  });

  it('refuses an empty or very long target before running anything', async () => {
    const { contents, calls } = fakeContents();
    const driver = new ElectronBotDriver(contents);
    await expect(driver.click('')).rejects.toThrow();
    await expect(driver.click('a'.repeat(BOT_TARGET_MAX + 1))).rejects.toThrow();
    expect(calls).toEqual([]);
  });

  it('types by focusing then inserting, and fails when focus does not land', async () => {
    const { contents, calls } = fakeContents([true, false]);
    const driver = new ElectronBotDriver(contents);
    await driver.type('#q', 'pizza');
    expect(calls.at(-1)).toBe('insert pizza');
    await expect(driver.type('#q', 'again')).rejects.toThrow(/focus/);
    expect(calls.filter((c) => c.startsWith('insert'))).toHaveLength(1);
  });

  it('click, read, leave and close', async () => {
    const { contents, calls } = fakeContents([true, false, 'Page text', 42]);
    const driver = new ElectronBotDriver(contents);
    await driver.click('#go');
    await expect(driver.click('#missing')).rejects.toThrow();
    expect(await driver.read()).toBe('Page text');
    expect(await driver.read()).toBe('');
    await driver.open('https://example.com/');
    expect(driver.url()).toBe('https://example.com/');
    await driver.leave();
    expect(driver.url()).toBe('about:blank');
    await driver.close();
    await driver.close();
    expect(calls.filter((c) => c === 'close')).toHaveLength(1);
    expect(driver.url()).toBe('about:blank');
    await expect(driver.read()).rejects.toThrow(/closed/);
  });

  it('with the core browser, a password field on a real-shaped page is refused and nothing is typed', async () => {
    const { contents, calls } = fakeContents([{ tag: 'input', type: 'password', name: 'pw' }]);
    const b = new BotBrowser({ driver: new ElectronBotDriver(contents) });
    await b.open('https://example.com/login');
    await expect(b.type('#pw', 'hunter2')).rejects.toBeInstanceOf(BrowserRefusedError);
    expect(calls.some((c) => c.startsWith('insert'))).toBe(false);
  });
});
