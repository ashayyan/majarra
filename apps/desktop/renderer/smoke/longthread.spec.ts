import { expect, test, type Page } from '@playwright/test';
import en from '../src/i18n/en.json' with { type: 'json' };
import { chatApp, openChat, TALK } from './chatApp';

// P1.5-F2: a 2,000-message thread against the real renderer build, with the preload stubbed at
// the window.majarra boundary (as runpanel.spec.ts does). thread.get pages like main does, and
// every tenth reply carries a stored tool call whose input comes only from tool.get.

const THREAD = { id: '3f1c2a8e-6b1d-4c1e-9f3a-1a2b3c4d5e02', title: 'Fix CI on Windows runner', updatedAt: '2026-12-09T18:05:00.000Z' };

async function stubLongThread(page: Page): Promise<void> {
  await page.addInitScript(
    ({ thread }) => {
      const toolGets: string[] = [];
      const pad = (n: number) => String(n).padStart(12, '0');
      const messages = Array.from({ length: 2000 }, (_, i) => {
        const user = i % 2 === 0;
        const text = user
          ? i % 6 === 0
            ? `Question ${i}: how do we run the interface tests on Windows?`
            : `Question ${i}: why does the CI job time out?`
          : i % 4 === 1
            ? `Reply ${i}: run \`pnpm test\` and then read **the log**.

- Step one: install the packages.
- Step two: run the tests.`
            : `Reply ${i}: the runner needs \`ELECTRON_SKIP_BINARY_DOWNLOAD=1\` before install, then the job is green.`;
        const tools =
          !user && i % 10 === 1
            ? [
                { id: `00000000-0000-4000-8000-${pad(i)}`, name: 'Bash', target: 'pnpm -r test', status: 'done' },
                { id: `00000000-0000-4000-9000-${pad(i)}`, name: 'Read', target: 'docs/TASKS.md', status: 'done' },
              ]
            : undefined;
        return {
          id: `10000000-0000-4000-8000-${pad(i)}`,
          threadId: thread.id,
          role: user ? 'user' : 'assistant',
          text,
          createdAt: thread.updatedAt,
          ...(tools ? { tools } : {}),
        };
      });
      const full = { ...thread, createdAt: thread.updatedAt };
      const api = {
        channels: ['app.ping', 'engine.detect', 'thread.list', 'thread.get', 'tool.get', 'approval.listPending'],
        invoke: async (channel: string, payload: Record<string, unknown>) => {
          switch (channel) {
            case 'engine.detect':
              return { ok: true, data: { state: 'ready', version: '2.1.0' } };
            case 'thread.list':
              return { ok: true, data: [full] };
            case 'thread.get': {
              const limit = typeof payload.limit === 'number' ? payload.limit : messages.length;
              const end = typeof payload.before === 'string' ? messages.findIndex((m) => m.id === payload.before) : messages.length;
              const start = Math.max(0, end - limit);
              return { ok: true, data: { ...full, messages: messages.slice(start, end), hasMore: start > 0 } };
            }
            case 'tool.get': {
              const id = String(payload.toolRunId);
              toolGets.push(id);
              const input = JSON.stringify({ command: 'pnpm -r test', description: 'Run every package test' }, null, 2);
              return { ok: true, data: { id, name: 'Bash', status: 'done', input } };
            }
            case 'approval.listPending':
              return { ok: true, data: { approvals: [] } };
            default:
              return { ok: false, error: { code: 'NOT_IMPLEMENTED', message: 'stub' } };
          }
        },
        onRunEvent: () => () => undefined,
      };
      Object.assign(window, { majarra: Object.freeze(api), __toolGets: toolGets });
    },
    { thread: THREAD },
  );
}

async function openLongThread(page: Page): Promise<void> {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('/');
  await page.getByRole('button', { name: /Fix CI on Windows runner/ }).first().click();
  await expect(page.locator('.chat-log')).toContainText('Reply 1999');
}

const rowCount = (page: Page) => page.locator('.chat-log > li.chat-row').count();

test('1280: a 2,000-message thread opens at its end with few rows mounted, and pages back on scroll', async ({ page }) => {
  await stubLongThread(page);
  await openLongThread(page);
  const log = page.locator('.chat-log');
  // At the end: the last message is in view.
  const atEnd = await log.evaluate((el) => el.scrollHeight - el.scrollTop - el.clientHeight);
  expect(atEnd).toBeLessThan(48);
  expect(await rowCount(page)).toBeLessThanOrEqual(60);
  await expect(page.getByRole('button', { name: 'Jump to latest' })).toHaveCount(0);

  // Scroll to the top of the first page: the page before comes in front, rows stay bounded.
  for (let i = 0; i < 3; i++) {
    await log.evaluate((el) => {
      el.scrollTop = 0;
    });
    await page.waitForTimeout(150);
  }
  await expect(log.locator('li.chat-row').first()).not.toHaveAttribute('aria-setsize', '100');
  expect(await rowCount(page)).toBeLessThanOrEqual(60);

  // Scrolled up: jump to latest brings the end back and follows again.
  const jump = page.getByRole('button', { name: 'Jump to latest' });
  await expect(jump).toBeVisible();
  await jump.click();
  await expect(jump).toHaveCount(0);
  await expect(log).toContainText('Reply 1999');
  await expect(page.getByRole('textbox', { name: 'Your message' })).toBeFocused();
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
});

test('1280: a stored tool row fetches its input on open, once', async ({ page }) => {
  await stubLongThread(page);
  await openLongThread(page);
  // The steps of a reply are folded into one line.
  await page.locator('.chat-log .steps-head').last().click();
  const toggle = page.locator('.chat-log .tool-toggle').last();
  await toggle.scrollIntoViewIfNeeded();
  await expect(toggle).toHaveAttribute('aria-expanded', 'false');
  expect(await page.evaluate(() => (window as unknown as { __toolGets: string[] }).__toolGets.length)).toBe(0);
  await toggle.click();
  await expect(page.locator('.chat-log .tool-detail pre').last()).toContainText('Run every package test');
  await toggle.click();
  await toggle.click();
  expect(await page.evaluate(() => (window as unknown as { __toolGets: string[] }).__toolGets.length)).toBe(1);
});

for (const width of [1280, 360]) {
  test(`${width}: a chat longer than the window has one scroller, and the message box stays at the bottom`, async ({ page }) => {
    await page.setViewportSize({ width, height: 800 });
    const said = Array.from({ length: 24 }, (_, i) => [
      { role: 'user' as const, text: `Question ${i}: why does the job time out?` },
      { role: 'assistant' as const, text: `Reply ${i}: the runner waits for a port.\n\n- Free the port.\n- Run it again.` },
    ]).flat();
    await chatApp(page, { messages: { [TALK]: said } });
    await openChat(page, TALK);
    const box = page.getByRole('textbox', { name: en.chatPromptLabel });
    await box.fill('And now?');
    await box.press('Enter');
    // A reply that ended here says what it took, also to a screen reader.
    await expect(page.locator('.chat-log .chat-row').last().locator('.reply-chip[data-kind="time"]')).toBeAttached();
    const scrollers = () =>
      page.evaluate(() =>
        [...document.querySelectorAll('main, main *')]
          .filter((el) => el.scrollHeight > el.clientHeight + 1 && /auto|scroll/.test(getComputedStyle(el).overflowY))
          .map((el) => el.className),
      );
    expect(await scrollers()).toEqual(['chat-log']);
    const dock = page.locator('.chat-composer');
    const before = await dock.boundingBox();
    await dock.hover();
    await page.mouse.wheel(0, 900);
    await page.waitForTimeout(200);
    expect(await dock.boundingBox()).toEqual(before);
  });
}
