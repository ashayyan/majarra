/** P12-C4: back to a page after a pause, with plain fields only. */
import { describe, expect, it } from 'vitest';
import { BLANK, BotBrowser, type BrowserDriver } from '../../src/browser/bot-browser.js';
import { BrowserTools, BROWSER_TOOL_PREFIX } from '../../src/browser/browser-tools.js';
import type { FieldInfo } from '../../src/browser/field-guard.js';
import { keepableText, resumableUrl } from '../../src/browser/page-resume.js';

function page(fields: Record<string, FieldInfo>) {
  const typed: string[] = [];
  let here = BLANK;
  const driver: BrowserDriver = {
    open: async (url) => void (here = url),
    url: () => here,
    field: async (t) => fields[t] ?? null,
    type: async (t, v) => void typed.push(`${t}=${v}`),
    click: async (t) => {
      if (t === '#next') here = 'https://shop.example/step-2';
    },
    read: async () => '',
    leave: async () => void (here = BLANK),
    close: async () => undefined,
  };
  return { browser: new BotBrowser({ driver }), typed };
}

const FORM: Record<string, FieldInfo> = {
  '#name': { tag: 'input', type: 'text', name: 'full_name' },
  '#city': { tag: 'input', type: 'text', name: 'city' },
  '#note': { tag: 'textarea', name: 'note' },
  '#pw': { tag: 'input', type: 'password', name: 'pw' },
};

describe('resumableUrl and keepableText', () => {
  it('drops the fragment and query parts that can carry a sign-in', () => {
    expect(resumableUrl('https://shop.example/cart?item=4&token=abc&session_id=9#top')).toBe('https://shop.example/cart?item=4');
    expect(resumableUrl('https://x.example/cb?code=123&state=s&page=2')).toBe('https://x.example/cb?page=2');
  });

  it('keeps plain text and never a card, account number or key', () => {
    expect(keepableText('Riyadh')).toBe(true);
    expect(keepableText('4111 1111 1111 1111')).toBe(false);
    expect(keepableText('SA0380000000608010167519')).toBe(false);
    expect(keepableText('sk-abcdefghijklmnopqrstuvwx')).toBe(false);
    expect(keepableText('x'.repeat(5_000))).toBe(false);
  });
});

describe('BotBrowser snapshot and restore', () => {
  it('fills plain fields again and leaves out anything that turned into a guarded field', async () => {
    const first = page(FORM);
    await first.browser.open('https://shop.example/checkout?token=abc');
    await first.browser.type('#name', 'Ahmed');
    await first.browser.type('#city', 'Riyadh');
    await first.browser.type('#note', '4111 1111 1111 1111');
    const saved = first.browser.snapshot();
    if (saved === null) throw new Error('no snapshot');
    expect(saved).toEqual({
      url: 'https://shop.example/checkout',
      fields: [
        { target: '#name', text: 'Ahmed' },
        { target: '#city', text: 'Riyadh' },
      ],
    });

    // The page changed while paused: the city box is now a password box, and the name box is gone.
    const second = page({ '#city': { tag: 'input', type: 'password' }, '#note': FORM['#note'] as FieldInfo });
    const result = await second.browser.restore(saved);
    expect(result).toEqual({ filled: 0, skipped: 2 });
    expect(second.typed).toEqual([]);

    const third = page(FORM);
    expect(await third.browser.restore(saved)).toEqual({ filled: 2, skipped: 0 });
    expect(third.typed).toEqual(['#name=Ahmed', '#city=Riyadh']);
  });

  it('forgets fields once the bot moves to another page, and has nothing with no page open', async () => {
    const { browser } = page(FORM);
    expect(browser.snapshot()).toBeNull();
    await browser.open('https://shop.example/checkout');
    await browser.type('#name', 'Ahmed');
    await browser.click('#next');
    expect(browser.snapshot()).toEqual({ url: 'https://shop.example/step-2', fields: [] });
  });

  it('resume goes back once through the tool, and says when there is nothing', async () => {
    const saved = { url: 'https://shop.example/checkout', fields: [{ target: '#name', text: 'Ahmed' }] };
    let last: typeof saved | null = saved;
    const { browser, typed } = page(FORM);
    const tools = new BrowserTools({
      browser: () => browser,
      lastPage: () => {
        const p = last;
        last = null;
        return p;
      },
    });
    const done = await tools.call(`${BROWSER_TOOL_PREFIX}resume`, {});
    expect(done).toEqual({ isError: false, text: 'Back on https://shop.example/checkout. Filled 1 field again.' });
    expect(typed).toEqual(['#name=Ahmed']);
    expect((await tools.call(`${BROWSER_TOOL_PREFIX}resume`, {})).isError).toBe(true);
  });
});
