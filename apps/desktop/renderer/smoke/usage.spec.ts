import { expect, test, type Page } from '@playwright/test';
import { expectNoAxeViolations } from './axe';

/** DESIGN.md F3: the language switch left the title bar; the palette (or Settings) switches it. */
async function toEnglish(page: Page) {
  await expect(page.getByRole('button', { name: 'أوقف كل البوتات' })).toBeVisible();
  await page.keyboard.press('Control+KeyK');
  await page.getByRole('combobox', { name: 'الأوامر' }).fill('English');
  await page.keyboard.press('Enter');
  await expect(page.locator('html')).toHaveAttribute('dir', 'ltr');
}

// P1-F3: the usage screen against the real renderer build, with the preload stubbed at the
// window.majarra boundary (as palette.spec.ts does): 14 days from usage.daily, today's runs from
// usage.runs for one bot thread, usage.today for the header.

const THREAD = { id: '3f1c2a8e-6b1d-4c1e-9f3a-1a2b3c4d5e02', title: 'Fix CI on Windows runner', updatedAt: '2026-12-09T18:05:00.000Z' };
const BOT = { id: '7b0c1d2e-3f40-4a51-8b62-7c8d9e0f1a03', name: 'Computer operator' };

async function stubPreload(page: Page): Promise<void> {
  await page.addInitScript(
    ({ thread, bot }) => {
      const pad = (n: number) => String(n).padStart(2, '0');
      const key = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
      const now = new Date();
      const costs = [0.04, 0, 0.12, 0.03, 0.09, 0, 0, 0.05, 0.17, 0.07, 0.02, 0.16, 0.14, 0.08];
      const days = costs.map((costUsd, i) => {
        const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() - (costs.length - 1 - i), 12);
        const tokens = Math.round(costUsd * 600_000);
        const runs = costUsd > 0 ? 1 + (i % 4) : 0;
        return { day: key(d), tokens, inputTokens: tokens, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0, costUsd, backgroundCostUsd: 0, runs };
      });
      const at = (minutesAgo: number) => new Date(now.getTime() - minutesAgo * 60_000);
      // Keep today's runs on today even just after midnight.
      const start = (m: number) => (key(at(m)) === key(now) ? at(m) : now).toISOString();
      const run = (n: number, minutesAgo: number, reconciliation: string, model: string | null) => ({
        runId: `smoke-run-${n}`,
        startedAt: start(minutesAgo),
        endedAt: null,
        status: reconciliation === 'otel_only' ? 'cancelled' : 'done',
        engine: 'claude',
        model,
        purpose: 'foreground',
        inputTokens: 1840,
        outputTokens: 412,
        cacheReadTokens: 21_000,
        cacheWriteTokens: 1200,
        tokens: 24_452,
        costUsd: 0.0186,
        costSource: reconciliation === 'otel_only' ? 'otel' : 'result',
        otelCostUsd: reconciliation === 'result_only' ? null : 0.0186,
        reconciliation,
      });
      const runs = [run(1, 3, 'match', 'claude-sonnet-4-5'), run(2, 2, 'mismatch', 'claude-opus-4-5'), run(3, 1, 'otel_only', null)];
      const full = { ...thread, createdAt: thread.updatedAt, botId: bot.id };
      const api = {
        channels: [
          'app.ping',
          'engine.detect',
          'thread.list',
          'thread.create',
          'thread.get',
          'thread.send',
          'approval.decide',
          'bot.list',
          'usage.today',
          'usage.runs',
          'usage.daily',
        ],
        invoke: async (channel: string) => {
          switch (channel) {
            case 'engine.detect':
              return { ok: true, data: { state: 'ready', version: '2.1.0' } };
            case 'thread.list':
              return { ok: true, data: [full] };
            case 'thread.get':
              return { ok: true, data: { ...full, messages: [] } };
            case 'bot.list':
              return {
                ok: true,
                data: {
                  bots: [
                    {
                      ...bot,
                      avatar: 'rose',
                      rolePrompt: '',
                      description: '',
                      engine: 'claude',
                      model: null,
                      approvalLevel: 'ask_always',
                      budgetDaily: null,
                      tone: null,
                      createdAt: thread.updatedAt,
                      updatedAt: thread.updatedAt,
                    },
                  ],
                },
              };
            case 'usage.today':
              return { ok: true, data: { tokens: 48_000, costUsd: 0.08, backgroundCostUsd: 0.002, capUsd: 2 } };
            case 'usage.runs':
              return { ok: true, data: { runs } };
            case 'usage.daily':
              return { ok: true, data: { days } };
            default:
              return { ok: false, error: { code: 'NOT_IMPLEMENTED', message: 'stub' } };
          }
        },
      };
      // No run events in this spec; the chat only needs the channel to show its composer.
      Object.defineProperty(window, 'majarra', { value: { ...api, onRunEvent: () => () => undefined } });
    },
    { thread: THREAD, bot: BOT },
  );
}

/** How far the runs table scrolls sideways; 0 when every column is in view. */
const sideways = (page: Page) => page.locator('.usage-table-wrap').evaluate((el) => el.scrollWidth - el.clientWidth);

const overflow = (page: Page) =>
  page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);

test.beforeEach(async ({ page }) => {
  await stubPreload(page);
  await page.setViewportSize({ width: 1280, height: 800 });
});

for (const theme of ['dark', 'light'] as const) {
  for (const lang of ['ar', 'en'] as const) {
    test(`usage ${theme} ${lang}: opens from the Today tile, bars, runs and the check legend`, async ({ page }, info) => {
      await page.addInitScript((t) => localStorage.setItem('majarra.theme', t), theme);
      await page.goto('/');
      if (lang === 'en') await toEnglish(page);
      const en = lang === 'en';
      await page.getByRole('button', { name: en ? 'Open usage' : 'افتح الاستهلاك' }).click();
      await expect(page.getByRole('heading', { level: 2, name: en ? 'Usage' : 'الاستهلاك' })).toBeFocused();

      const chart = page.getByRole('figure');
      await expect(chart.locator('.usage-bar-btn')).toHaveCount(14);
      await expect(chart.locator('.usage-bar-btn[aria-pressed="true"]')).toHaveCount(1);
      // The display face at 36 px for the main number, never below 24 px.
      const sizes = await page.locator('.usage .num-display').evaluateAll((els) => els.map((e) => getComputedStyle(e).fontSize));
      expect(sizes[0]).toBe('36px');
      for (const s of sizes) expect(Number.parseFloat(s)).toBeGreaterThanOrEqual(24);

      const table = page.locator('.usage-table--runs');
      await expect(table.locator('tbody tr')).toHaveCount(3);
      await expect(table.getByText(BOT.name).first()).toBeVisible();
      await expect(table.locator('.usage-check')).toHaveText(en ? ['OTel only', 'Mismatch', 'Match'] : ['OTel فقط', 'غير متطابق', 'متطابق']);
      // Every column fits at 1280: no sideways scroll in the table or the window.
      expect(await sideways(page)).toBeLessThanOrEqual(0);
      expect(await sideways(page)).toBeLessThanOrEqual(0);
      // The run panel steps aside while the screen is open.
      await expect(page.locator('.run-slot')).toBeHidden();

      await page.screenshot({ path: info.outputPath(`usage-${theme}-${lang}-1280.png`) });
      await page.setViewportSize({ width: 1024, height: 768 });
      expect(await sideways(page)).toBeLessThanOrEqual(0);
      await page.screenshot({ path: info.outputPath(`usage-${theme}-${lang}-1024.png`) });
    });
  }
}

test('keyboard: Tab reaches a day, its numbers show, Enter picks it, Esc goes back to the chat', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'افتح الاستهلاك' }).click();
  const bars = page.locator('.usage-bar-btn');
  await expect(bars).toHaveCount(14);
  const first = bars.first();
  // From the title, Tab walks the header (back, Hijri dates), the over-time switches and the two
  // metric buttons before it reaches the first day; count the stops rather than hard-code them.
  await expect(page.getByRole('heading', { level: 2, name: 'الاستهلاك' })).toBeFocused();
  for (let i = 0; i < 40 && !(await first.evaluate((el) => el === document.activeElement)); i += 1) {
    await page.keyboard.press('Tab');
  }
  await expect(first).toBeFocused();
  await expect(first.locator('.usage-tip')).toBeVisible();
  expect(await first.evaluate((el) => getComputedStyle(el).outlineWidth)).toBe('2px');
  await page.keyboard.press('Enter');
  await expect(first).toHaveAttribute('aria-pressed', 'true');
  await page.keyboard.press('Escape');
  await expect(page.locator('.usage')).toHaveCount(0);
  await expect(page.getByRole('textbox', { name: 'رسالتك' })).toBeFocused();
});

test('Ctrl+K finds the usage screen in English while the UI is Arabic', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByRole('button', { name: 'افتح الاستهلاك' })).toBeVisible();
  await page.keyboard.press('Control+KeyK');
  await page.getByRole('combobox', { name: /^(الأوامر|Commands)$/ }).fill('usage');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('heading', { level: 2, name: 'الاستهلاك' })).toBeVisible();
});

test('reduced motion: the bars stand still', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/');
  await page.getByRole('button', { name: 'افتح الاستهلاك' }).click();
  const names = await page.locator('.usage-bar').evaluateAll((els) => els.map((e) => getComputedStyle(e).animationName));
  expect(names.length).toBeGreaterThan(0);
  for (const n of names) expect(n).toBe('none');
});

// UX-9 (DESIGN.md §4): the wide rail ends with Usage, Trophies, Connected apps and Settings; the open one is marked.
test('the rail foot opens Usage and Settings and marks the open one', async ({ page }) => {
  await page.goto('/');
  const places = page.getByRole('list', { name: 'الاستهلاك والجوائز والتطبيقات والإعدادات' });
  await expect(places.getByRole('button')).toHaveText(['الاستهلاك', 'الجوائز', 'التطبيقات المتصلة', 'الإعدادات']);
  await places.getByRole('button', { name: 'الاستهلاك' }).click();
  await expect(page.getByRole('heading', { level: 2, name: 'الاستهلاك' })).toBeVisible();
  await expect(places.getByRole('button', { name: 'الاستهلاك' })).toHaveAttribute('aria-current', 'page');
  await places.getByRole('button', { name: 'الإعدادات' }).click();
  await expect(page.getByRole('heading', { level: 2, name: 'الإعدادات' })).toBeVisible();
  await expect(places.getByRole('button', { name: 'الإعدادات' })).toHaveAttribute('aria-current', 'page');
  expect(await overflow(page)).toBeLessThanOrEqual(0);
});

// UX-14 (DESIGN.md §7): axe on Home, Usage, both Trophies tabs, every Settings tab and every Connected apps tab.
test('axe: Home, Usage, Settings and Connected apps have no WCAG A or AA violations', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByRole('button', { name: 'أوقف كل البوتات' })).toBeVisible();
  await expectNoAxeViolations(page, 'home');
  const places = page.getByRole('list', { name: 'الاستهلاك والجوائز والتطبيقات والإعدادات' });
  for (const name of ['الاستهلاك', 'الجوائز', 'الإعدادات', 'التطبيقات المتصلة']) {
    await places.getByRole('button', { name }).click();
    await expect(page.getByRole('heading', { level: 2, name })).toBeVisible();
    const tabs = page.locator('main [role="tablist"] [role="tab"]');
    const count = await tabs.count();
    if (count === 0) await expectNoAxeViolations(page, name);
    for (let i = 0; i < count; i++) {
      await tabs.nth(i).click();
      await expectNoAxeViolations(page, `${name} / ${(await tabs.nth(i).textContent())?.trim()}`);
    }
  }
});
