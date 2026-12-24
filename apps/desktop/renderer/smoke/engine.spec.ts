import { expect, test, type Page } from '@playwright/test';
import en from '../src/i18n/en.json' with { type: 'json' };

// P1-F4b: the connect screen against engine.detect, with the IPC stubbed at the preload
// boundary. A fake window.majarra answers engine.detect with each state, so the real
// renderer build runs its real code path: bridge, detect, card, install link. By default the
// stub has no openExternal hook, like today's preload (P1-B6): the install link is then a plain
// target=_blank link that main's window-open handler sends to the browser.

const STATES = ['not_installed', 'signed_out', 'ready', 'unsupported_version'] as const;
type State = (typeof STATES)[number];
const INSTALL_URL = 'https://docs.claude.com/en/docs/claude-code/setup';

interface StubOptions {
  state: State;
  version?: string;
  /** A preload openExternal hook that opens ('ok') or refuses. Absent: no hook, as today. */
  openExternal?: 'ok' | 'refuse';
}

async function stubPreload(page: Page, options: StubOptions): Promise<void> {
  await page.addInitScript((o: StubOptions) => {
    const calls: { channel: string; payload: unknown }[] = [];
    const opened: string[] = [];
    const api: Record<string, unknown> = {
      channels: ['app.ping', 'engine.detect', 'thread.list', 'thread.create', 'thread.get', 'thread.send', 'approval.decide'],
      invoke: async (channel: string, payload: unknown) => {
        calls.push({ channel, payload });
        if (channel === 'engine.detect') {
          return { ok: true, data: o.version ? { state: o.state, version: o.version } : { state: o.state } };
        }
        if (channel === 'thread.list') return { ok: true, data: [] };
        return { ok: false, error: { code: 'NOT_IMPLEMENTED', message: 'stub' } };
      },
      onRunEvent: () => () => {},
    };
    if (o.openExternal) {
      api.openExternal = async (url: string) => {
        opened.push(url);
        return o.openExternal === 'ok' && url.startsWith('https://')
          ? { ok: true, data: null }
          : { ok: false, error: { code: 'FORBIDDEN_URL', message: 'stub' } };
      };
    }
    Object.assign(window, { majarra: Object.freeze(api), __stub: { calls, opened } });
  }, options);
}

const gate = (page: Page) => page.getByTestId('engine-gate');
const card = (page: Page) => page.getByRole('region', { name: 'Claude Code' });

for (const width of [1280, 360]) {
  for (const state of STATES) {
    test(`connect ${state} ${width}px: no sideways scroll, no secret field`, async ({ page }, info) => {
      await stubPreload(page, { state, version: state === 'unsupported_version' ? '0.9.3' : '2.1.0' });
      await page.setViewportSize({ width, height: 800 });
      await page.goto('/');

      await expect(gate(page)).toHaveAttribute('aria-busy', 'false');

      const calls = await page.evaluate(() => (window as unknown as { __stub: { calls: { channel: string }[] } }).__stub.calls);
      expect(calls.filter((c) => c.channel === 'engine.detect')).toHaveLength(1);

      if (state === 'ready') {
        await expect(card(page)).toHaveCount(0);
      } else {
        await expect(card(page)).toBeVisible();
        // The card's start edge is its left edge, lined up with the chat below it.
        const box = await card(page).boundingBox();
        const chat = await page.locator('.chat-layer > .chat').boundingBox();
        expect(box && chat && Math.abs(box.x - chat.x) < 2).toBe(true);
        // Dec 17 tidy-up: not signed in is a slim banner, so a waiting card below stays in view.
        if (state === 'signed_out') expect(box && box.height <= (width >= 1024 ? 80 : 128), `banner ${box?.height}px tall`).toBe(true);
      }

      await page.evaluate(async () => {
        await document.fonts.ready;
      });
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
      expect(overflow).toBeLessThanOrEqual(0);

      // No password or token field anywhere; the only text field is the chat composer.
      await expect(page.locator('input[type="password"]')).toHaveCount(0);
      await expect(gate(page).locator('input, textarea, [contenteditable]')).toHaveCount(0);
      // The one field is the composer; the "+" menu's hidden image picker is not a field to type in.
      await expect(page.locator('input:not([type="file"]), textarea, [contenteditable]')).toHaveCount(1);

      await page.screenshot({ path: info.outputPath(`connect-${state}-${width}.png`), fullPage: true });
    });
  }
}

test('install link without a preload hook opens the vendor page as a new window for main to route', async ({
  page,
  context,
}) => {
  // Main's window-open handler turns this into shell.openExternal; here the page is stubbed.
  await context.route('https://docs.claude.com/**', (route) => route.fulfill({ status: 200, body: 'vendor page' }));
  await stubPreload(page, { state: 'not_installed' });
  await page.goto('/');
  const link = page.getByRole('link', { name: 'Open the install page' });
  await expect(link).toHaveAttribute('target', '_blank');
  await expect(link).toHaveAttribute('rel', 'noopener noreferrer');
  const [popup] = await Promise.all([page.waitForEvent('popup'), link.click()]);
  expect(popup.url()).toBe(INSTALL_URL);
  await expect(page.getByRole('alert')).toHaveCount(0);
});

test('install link with a preload hook opens the vendor page through it, not a window', async ({ page }) => {
  await stubPreload(page, { state: 'not_installed', openExternal: 'ok' });
  await page.goto('/');
  const popups: string[] = [];
  page.on('popup', (p) => popups.push(p.url()));
  await page.getByRole('link', { name: 'Open the install page' }).click();
  await expect
    .poll(() => page.evaluate(() => (window as unknown as { __stub: { opened: string[] } }).__stub.opened))
    .toEqual([INSTALL_URL]);
  expect(popups).toEqual([]);
  await expect(page.getByRole('alert')).toHaveCount(0);
});

test('when the preload hook refuses, the card shows the link to copy', async ({ page }) => {
  await stubPreload(page, { state: 'not_installed', openExternal: 'refuse' });
  await page.setViewportSize({ width: 360, height: 800 });
  await page.goto('/');
  await page.getByRole('link', { name: 'Open the install page' }).click();
  await expect(page.getByRole('alert')).toContainText('Copy the link');
  await expect(page.getByText(INSTALL_URL)).toBeVisible();
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(0);
});

test('check again asks main a second time and clears the card once ready', async ({ page }) => {
  await page.addInitScript(() => {
    const answers = [{ state: 'signed_out' }, { state: 'ready', version: '2.1.0' }];
    Object.assign(window, {
      majarra: {
        channels: ['app.ping', 'engine.detect', 'thread.list', 'thread.create', 'thread.get', 'thread.send', 'approval.decide'],
        invoke: async (channel: string) =>
          channel === 'engine.detect'
            ? { ok: true, data: answers.shift() ?? { state: 'ready' } }
            : channel === 'thread.list'
              ? { ok: true, data: [] }
              : { ok: false, error: { code: 'NOT_IMPLEMENTED', message: 'stub' } },
        onRunEvent: () => () => {},
      },
    });
  });
  await page.goto('/');
  await expect(card(page)).toBeVisible();
  await page.getByRole('button', { name: 'Check again' }).click();
  await expect(card(page)).toHaveCount(0);
});

// The composer's row: "+", when to ask, the model and Send share one line at any width, and Send is last.
for (const width of [360, 1280]) {
  test(`composer ${width}px: "+", the choices and Send share one row`, async ({ page }) => {
    await stubPreload(page, { state: 'ready', version: '2.1.0' });
    await page.setViewportSize({ width, height: 800 });
    await page.goto('/');
    const send = page.locator('.chat-actions button[type="submit"]');
    const plus = page.locator('.chat-actions .plus-menu > button');
    const ask = page.locator('.chat-actions').getByRole('button', { name: `${en.chatModeLabel}: ${en.chatModeAskRisky}` });
    const model = page.locator('.chat-actions').getByRole('button', { name: `${en.chatModelLabel}: ${en.chatModelDefault}` });
    await expect(send).toBeVisible();
    await expect(plus).toHaveAttribute('aria-label', /.+/);
    const [last, ...rest] = await Promise.all([send, plus, ask, model].map(async (l) => (await l.boundingBox()) ?? { x: 0, y: 0, width: 0, height: 0 }));
    for (const b of rest) {
      expect(Math.abs((last?.y ?? 0) + (last?.height ?? 0) / 2 - (b.y + b.height / 2)), `send ${JSON.stringify(last)}, other ${JSON.stringify(b)}`).toBeLessThan(4);
      expect(b.x + b.width).toBeLessThanOrEqual(last?.x ?? 0);
    }
    // Both menus open whole, inside the window.
    for (const button of [plus, ask]) {
      await button.click();
      const menu = await page.locator('.plus-pop, .pick-pop').boundingBox();
      expect(menu && menu.x >= 0 && menu.x + menu.width <= width && menu.y >= 0, JSON.stringify(menu)).toBe(true);
      await page.keyboard.press('Escape');
      await expect(button).toBeFocused();
    }
  });
}
