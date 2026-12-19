/**
 * Every bot has a browser of its own: a partition named after the bot, tabs up to a cap, control
 * passed per bot, and a hand-back that tells the bot what the person changed.
 */
import { describe, expect, it } from 'vitest';
import { BOT_PARTITION } from '../../src/browser/address-policy.js';
import { BLANK, BotBrowser, BROWSER_TABS_MAX, BrowserRefusedError, type BrowserDriver, type BrowserTab } from '../../src/browser/bot-browser.js';
import { BOT_PARTITION_PREFIX, botPartition, isBotPartition } from '../../src/browser/bot-partitions.js';
import { BROWSER_TOOL_PREFIX, BrowserTools } from '../../src/browser/browser-tools.js';
import * as core from '../../src/index.js';

const A = '0b5f3a52-6f0e-4b5c-9a7e-1c2d3e4f5a6b';
const B = '9c1d2e3f-4a5b-4c6d-8e7f-a1b2c3d4e5f6';

/** Pages in memory, one per tab; the driver's calls act on the active tab. */
function tabbedDriver() {
  let next = 1;
  const pages: { id: number; url: string; title: string }[] = [{ id: next++, url: BLANK, title: '' }];
  let active = 1;
  const page = () => pages.find((p) => p.id === active) ?? { id: 0, url: BLANK, title: '' };
  const driver: BrowserDriver = {
    open: async (url) => {
      const p = pages.find((x) => x.id === active);
      if (p) {
        p.url = url;
        p.title = `Title of ${new URL(url).host}`;
      }
    },
    url: () => page().url,
    title: () => page().title,
    field: async () => ({ tag: 'input', type: 'text', name: 'q' }),
    type: async () => undefined,
    click: async () => undefined,
    read: async () => 'text',
    leave: async () => undefined,
    close: async () => {
      pages.length = 0;
    },
    tabs: {
      list: (): BrowserTab[] => pages.map((p) => ({ id: p.id, url: p.url, title: p.title, active: p.id === active })),
      open: async (url) => {
        const p = { id: next++, url, title: `Title of ${new URL(url).host}` };
        pages.push(p);
        active = p.id;
      },
      activate: (id) => {
        if (!pages.some((p) => p.id === id)) return false;
        active = id;
        return true;
      },
      close: async (id) => {
        const i = pages.findIndex((p) => p.id === id);
        if (i < 0) return false;
        pages.splice(i, 1);
        if (active === id) active = pages[pages.length - 1]?.id ?? 0;
        return true;
      },
    },
  };
  return { driver, pages, setUrl: (url: string, title: string) => Object.assign(page(), { url, title }) };
}

describe('bot partitions', () => {
  it('names one persistent partition per bot, and the shared one for no bot', () => {
    expect(botPartition(A)).toBe(`persist:bot-${A}`);
    expect(botPartition(A.toUpperCase())).toBe(botPartition(A));
    expect(botPartition(B)).not.toBe(botPartition(A));
    expect(botPartition(null)).toBe(BOT_PARTITION);
    expect(botPartition(A).startsWith(BOT_PARTITION_PREFIX)).toBe(true);
  });

  it('refuses anything that is not a bot id, so no other partition can be named', () => {
    for (const bad of ['', 'x', '../majarra', `${A}/..`, 'persist:majarra-bots', `${A} `]) {
      expect(() => botPartition(bad)).toThrow();
    }
  });

  it('knows the bots\' partitions from every other', () => {
    expect(isBotPartition(botPartition(A))).toBe(true);
    expect(isBotPartition(BOT_PARTITION)).toBe(true);
    expect(isBotPartition('persist:majarra-print')).toBe(false);
    expect(isBotPartition('persist:bot-nope')).toBe(false);
    expect(isBotPartition('')).toBe(false);
  });

  it('is exported from the package', () => {
    expect(core.botPartition).toBe(botPartition);
    expect(core.isBotPartition).toBe(isBotPartition);
    expect(core.BROWSER_TABS_MAX).toBe(BROWSER_TABS_MAX);
  });
});

describe('a bot\'s tabs', () => {
  it('opens, switches and closes tabs, acting on the active one', async () => {
    const { driver } = tabbedDriver();
    const b = new BotBrowser({ driver });
    await b.open('https://one.example/');
    await b.newTab('https://two.example/');
    expect(b.url).toBe('https://two.example/');
    expect(b.tabs().map((t) => [t.id, t.active])).toEqual([
      [1, false],
      [2, true],
    ]);
    b.switchTab(1);
    expect(b.url).toBe('https://one.example/');
    await b.closeTab(2);
    expect(b.tabs()).toHaveLength(1);
  });

  it(`keeps at most ${BROWSER_TABS_MAX} tabs`, async () => {
    const { driver } = tabbedDriver();
    const b = new BotBrowser({ driver });
    for (let i = 1; i < BROWSER_TABS_MAX; i += 1) await b.newTab(`https://site${i}.example/`);
    expect(b.tabs()).toHaveLength(BROWSER_TABS_MAX);
    await expect(b.newTab('https://one-more.example/')).rejects.toMatchObject({ refusal: { reason: 'tab-limit' } });
    expect(b.tabs()).toHaveLength(BROWSER_TABS_MAX);
  });

  it('checks a new tab\'s address, and refuses an unknown tab', async () => {
    const { driver } = tabbedDriver();
    const b = new BotBrowser({ driver });
    await expect(b.newTab('http://plain.example/')).rejects.toMatchObject({ refusal: { reason: 'address' } });
    await expect(b.newTab('https://127.0.0.1/')).rejects.toBeInstanceOf(BrowserRefusedError);
    expect(() => b.switchTab(99)).toThrow(BrowserRefusedError);
    await expect(b.closeTab(99)).rejects.toMatchObject({ refusal: { reason: 'unknown-tab' } });
    expect(b.tabs()).toHaveLength(1);
  });

  it('refuses every tab step while the person has control', async () => {
    const { driver } = tabbedDriver();
    const b = new BotBrowser({ driver });
    await b.open('https://one.example/');
    b.takeControl('Sign in');
    expect(() => b.tabs()).toThrow(BrowserRefusedError);
    expect(() => b.switchTab(1)).toThrow(BrowserRefusedError);
    await expect(b.newTab('https://two.example/')).rejects.toMatchObject({ refusal: { reason: 'person-in-control' } });
    await expect(b.closeTab(1)).rejects.toMatchObject({ refusal: { reason: 'person-in-control' } });
  });
});

describe('hand-back', () => {
  it('tells the bot, once, the page and title the person left', async () => {
    const { driver, setUrl } = tabbedDriver();
    const b = new BotBrowser({ driver });
    await b.open('https://shop.example/login');
    b.takeControl('Sign in');
    setUrl('https://shop.example/account', 'Your account');
    b.handBack();
    const note = b.takeHandBackNote();
    expect(note).toContain('from https://shop.example/login');
    expect(note).toContain('The page open now is https://shop.example/account (titled "Your account").');
    expect(b.takeHandBackNote()).toBeNull();
  });

  it('says the page stayed the same when it did', async () => {
    const { driver } = tabbedDriver();
    const b = new BotBrowser({ driver });
    await b.open('https://shop.example/');
    b.takeControl('Paste the code');
    b.handBack();
    expect(b.takeHandBackNote()).toMatch(/^The person handed control back on the same page\./);
  });
});

describe('BrowserTools per bot', () => {
  it('sends each chat\'s calls to its own bot\'s browser', async () => {
    const browsers = new Map<string | null, BotBrowser>();
    const asked: (string | null)[] = [];
    const tools = new BrowserTools({
      browser: (botId) => {
        asked.push(botId);
        let b = browsers.get(botId);
        if (!b) {
          b = new BotBrowser({ driver: tabbedDriver().driver });
          browsers.set(botId, b);
        }
        return b;
      },
      botOf: (threadId) => (threadId === 'ta' ? A : threadId === 'tb' ? B : null),
    });
    const call = (tool: string, args: Record<string, unknown>, threadId?: string) =>
      tools.call(`${BROWSER_TOOL_PREFIX}${tool}`, args, undefined, threadId === undefined ? undefined : { threadId });
    await call('open', { url: 'https://a.example/' }, 'ta');
    await call('open', { url: 'https://b.example/' }, 'tb');
    await call('open', { url: 'https://shared.example/' });
    expect(browsers.get(A)?.url).toBe('https://a.example/');
    expect(browsers.get(B)?.url).toBe('https://b.example/');
    expect(browsers.get(null)?.url).toBe('https://shared.example/');
    // The person holds bot A's browser; bot B goes on.
    browsers.get(A)?.takeControl('Sign in');
    expect((await call('click', { target: '#go' }, 'ta')).isError).toBe(true);
    expect((await call('click', { target: '#go' }, 'tb')).isError).toBe(false);
    expect(asked).toContain(A);
  });

  it('lists, opens, switches and closes tabs as tools', async () => {
    const b = new BotBrowser({ driver: tabbedDriver().driver });
    const tools = new BrowserTools({ browser: () => b });
    const call = (tool: string, args: Record<string, unknown> = {}) => tools.call(`${BROWSER_TOOL_PREFIX}${tool}`, args);
    await call('open', { url: 'https://one.example/' });
    expect((await call('new_tab', { url: 'https://two.example/' })).text).toBe('Opened https://two.example/ in a new tab.');
    const listed = (await call('tabs')).text;
    expect(listed).toContain(`Your tabs (2 of ${BROWSER_TABS_MAX}):`);
    expect(listed).toContain('2. https://two.example/ (Title of two.example) [you act on this one]');
    expect((await call('switch_tab', { tab: 1 })).text).toBe('Now on tab 1: https://one.example/.');
    expect((await call('switch_tab', { tab: 'x' })).isError).toBe(true);
    expect((await call('close_tab', { tab: 2 })).text).toBe('Closed tab 2.');
    expect((await call('close_tab', { tab: 2 })).isError).toBe(true);
    expect((await call('where')).text).toBe('The page open now is https://one.example/ (titled "Title of one.example"). You have control.');
  });
});
