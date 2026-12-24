import { expect, test, type Page } from '@playwright/test';
import { expectNoAxeViolations } from './axe';

// The usage screen against the real renderer build, with the preload stubbed at the window.majarra
// boundary (as palette.spec.ts does): two plan accounts and one key from accounts.list, what the plans
// last reported from usage.plans, the days from usage.series, the keys' costs from usage.engines and
// today's runs from usage.runs for one bot thread.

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
        return {
          day: key(d),
          tokens,
          inputTokens: tokens,
          outputTokens: 0,
          cacheReadTokens: 0,
          cacheWriteTokens: 0,
          costUsd,
          backgroundCostUsd: 0,
          runs,
          costEstimated: false,
          uncostedRuns: 0,
          cacheShare: tokens > 0 ? 0 : null,
          failedRuns: i === 8 ? 1 : 0,
        };
      });
      const quiet = (day: string) => ({ ...days[1], day });
      const series = (n: number) =>
        Array.from({ length: n }, (_, i) => {
          const back = n - 1 - i;
          const day = key(new Date(now.getFullYear(), now.getMonth(), now.getDate() - back, 12));
          return days[days.length - 1 - back] ?? quiet(day);
        });
      const spent = (n: number) => days.slice(-n).reduce((s, d) => s + d.costUsd, 0);
      const account = (n: number, kind: string, engine: string, company: string, label: string, percent: number | null, capUsd: number | null) => ({
        accountId: `a0000000-0000-4000-8000-00000000000${n}`,
        kind,
        engine,
        company,
        label,
        planName: null,
        limitPercent: 90,
        capUsd,
        capTokens: null,
        ownProfile: false,
        needsSignIn: false,
        usage: { percent, source: percent === null ? 'none' : capUsd === null ? 'reported' : 'spend', resetsAt: null, monthUsd: capUsd === null ? 0 : 4.5, monthTokens: 0 },
      });
      const accounts = [
        account(1, 'claude_plan', 'claude', 'anthropic', 'Claude Max', 38, null),
        account(2, 'codex_plan', 'codex', 'openai', 'Codex Pro', 100, null),
        account(3, 'api_key', 'openai', 'openai', 'OpenAI key', 45, 10),
      ];
      const plan = (engine: string, usedPercent: number, full: boolean) => ({
        engine,
        usedPercent,
        windowMins: 300,
        resetsAt: now.getTime() + 7_200_000,
        reportedAt: now.getTime(),
        limitedAt: full ? now.getTime() : null,
        limitedUntil: full ? now.getTime() + 7_200_000 : null,
        full,
      });
      const at = (minutesAgo: number) => new Date(now.getTime() - minutesAgo * 60_000);
      // Keep today's runs on today even just after midnight.
      const start = (m: number) => (key(at(m)) === key(now) ? at(m) : now).toISOString();
      const run = (n: number, minutesAgo: number, reconciliation: string, model: string | null) => ({
        runId: `smoke-run-${n}`,
        startedAt: start(minutesAgo),
        endedAt: null,
        status: reconciliation === 'otel_only' ? 'cancelled' : 'done',
        engine: n === 3 ? 'openai' : 'claude',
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
          'usage.series',
          'usage.engines',
          'usage.plans',
          'accounts.list',
        ],
        invoke: async (channel: string, payload: { days?: number } = {}) => {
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
            case 'usage.series':
              return { ok: true, data: { days: series(payload.days ?? 30) } };
            case 'usage.engines':
              return {
                ok: true,
                data: { engines: [{ engine: 'openai', model: 'gpt-5.2', runs: 9, costedRuns: 9, costUsd: spent(payload.days ?? 30), costEstimated: false }] },
              };
            case 'usage.plans':
              return { ok: true, data: { plans: [plan('claude', 38, false), plan('codex', 100, true)] } };
            case 'accounts.list':
              return { ok: true, data: { accounts, ownOrder: false, settings: { askBeforeSwitch: false, sameCompany: false } } };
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
const sideways = (page: Page) => page.locator('.usage-table-wrap:has(.usage-table--runs)').evaluate((el) => el.scrollWidth - el.clientWidth);

const overflow = (page: Page) =>
  page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);

test.beforeEach(async ({ page }) => {
  await stubPreload(page);
  await page.setViewportSize({ width: 1280, height: 800 });
});

test('usage: leads with the limits, then money, then the days and their runs', async ({ page }, info) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'Open usage' }).click();
  await expect(page.getByRole('heading', { level: 2, name: 'Usage' })).toBeFocused();

  // The sentence says how much room is left, at the size of a screen's title.
  const lead = page.locator('.usage-lead-title');
  await expect(lead).toHaveText(/^Codex Pro is full until /);
  expect(await lead.evaluate((el) => getComputedStyle(el).fontSize)).toBe('32px');
  const limits = page.locator('.limits').first();
  await expect(limits.getByRole('meter')).toHaveCount(2);
  await expect(limits).not.toContainText('$');
  // Money stands on its own, below: today's leads at 32 px, the others at 22 px.
  const money = page.locator('.usage-money');
  const sizes = await money.locator('.figure').evaluateAll((els) => els.map((e) => getComputedStyle(e).fontSize));
  expect(sizes).toEqual(['32px', '22px', '22px']);
  await expect(money.locator('.day-chart-day')).toHaveCount(14);

  const chart = page.locator('.usage-activity').getByRole('figure');
  await expect(chart.locator('.day-chart-day')).toHaveCount(30);
  // The plot is one control; a thin column is never a target of its own (WCAG 2.5.8).
  await expect(chart.getByRole('slider')).toHaveCount(1);
  await expect(chart.locator('.day-chart-day[data-picked]')).toHaveCount(1);
  const table = page.locator('.usage-table--runs');
  await expect(table.locator('tbody tr')).toHaveCount(3);
  await expect(table.getByText(BOT.name).first()).toBeVisible();
  await expect(table.locator('.usage-check')).toHaveText(['OTel only', 'Mismatch', 'Match']);
  // Only the key's run has a price.
  await expect(table.locator('.usage-paid')).toHaveText([/^≈\$0\.019/, 'Plan', 'Plan']);
  // Every column fits at 1280: no sideways scroll in the table.
  expect(await sideways(page)).toBeLessThanOrEqual(0);
  // The run panel steps aside while the screen is open.
  await expect(page.locator('.run-slot')).toBeHidden();

  await page.screenshot({ path: info.outputPath('usage-1280.png') });
  await page.setViewportSize({ width: 1024, height: 768 });
  expect(await sideways(page)).toBeLessThanOrEqual(0);
  await page.screenshot({ path: info.outputPath('usage-1024.png') });
});

test('360 px: nothing widens the page, and a limit reads under its name, over its bar', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 740 });
  await page.goto('/');
  await page.getByRole('button', { name: 'Open usage' }).click();
  await expect(page.locator('.usage-table--runs tbody tr')).toHaveCount(3);
  expect(await overflow(page)).toBeLessThanOrEqual(0);
  const row = page.locator('.limit-row').first();
  const bar = await row.locator('.bar').boundingBox();
  const text = await row.locator('.limit-text').boundingBox();
  expect(bar && text && text.y + text.height <= bar.y).toBe(true);
});

test('keyboard: Tab reaches the chart once, its numbers show, the arrows pick a day, Esc goes back to the chat', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'Open usage' }).click();
  const days = page.locator('.usage-activity .day-chart-day');
  await expect(days).toHaveCount(30);
  const today = days.last();
  const plot = page.locator('.usage-activity').getByRole('slider');
  await expect(page.getByRole('heading', { level: 2, name: 'Usage' })).toBeFocused();
  // Count the stops rather than hard-code them; the 14 days of the money chart are one of them.
  let stops = 0;
  while (stops < 25 && !(await plot.evaluate((el) => el === document.activeElement))) {
    await page.keyboard.press('Tab');
    stops += 1;
  }
  await expect(plot).toBeFocused();
  await expect(plot).toHaveAttribute('aria-valuetext', /^Today, /);
  expect(await today.locator('.day-chart-slot').evaluate((el) => getComputedStyle(el).outlineWidth)).toBe('2px');
  await expect(today.locator('.day-chart-tip')).toBeVisible();
  await page.keyboard.press('ArrowLeft');
  const before = days.nth(28);
  await expect(plot).toBeFocused();
  await expect(before.locator('.day-chart-tip')).toBeVisible();
  await expect(today.locator('.day-chart-tip')).toBeHidden();
  // Walking to a day picks it: its runs show below, and the plot says the day.
  await expect(before).toHaveAttribute('data-picked', 'true');
  await expect(plot).toHaveAttribute('aria-valuenow', '29');
  await page.keyboard.press('Escape');
  await expect(page.locator('.usage')).toHaveCount(0);
  await expect(page.getByRole('textbox', { name: 'Your message' })).toBeFocused();
});

test('hover: the numbers of a day show beside it, inside the screen', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'Open usage' }).click();
  const days = page.locator('.usage-activity .day-chart-day');
  for (const day of [days.first(), days.last()]) {
    await day.hover();
    const tip = day.locator('.day-chart-tip');
    await expect(tip).toBeVisible();
    const box = await tip.boundingBox();
    const main = await page.locator('main').boundingBox();
    expect(box && main && box.x >= main.x && box.x + box.width <= main.x + main.width).toBe(true);
  }
});

test('Ctrl+K finds the usage screen', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByRole('button', { name: 'Open usage' })).toBeVisible();
  await page.keyboard.press('Control+KeyK');
  await page.getByRole('combobox', { name: 'Commands' }).fill('usage');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('heading', { level: 2, name: 'Usage' })).toBeVisible();
});

test('reduced motion: the bars stand still', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/');
  await page.getByRole('button', { name: 'Open usage' }).click();
  await expect(page.locator('.usage-activity .day-chart-bar').first()).toBeVisible();
  const names = await page.locator('.day-chart-bar').evaluateAll((els) => els.map((e) => getComputedStyle(e).animationName));
  expect(names.length).toBeGreaterThan(0);
  for (const n of names) expect(n).toBe('none');
});

// UX-9 (DESIGN.md §4): the wide rail ends with Usage, Trophies, Connected apps and Settings; the open one is marked.
test('the rail foot opens Usage and Settings and marks the open one', async ({ page }) => {
  await page.goto('/');
  const places = page.getByRole('list', { name: 'Usage, trophies, apps and settings' });
  await expect(places.getByRole('button')).toHaveText(['Usage', 'Trophies', 'Connected apps', 'Settings']);
  await places.getByRole('button', { name: 'Usage' }).click();
  await expect(page.getByRole('heading', { level: 2, name: 'Usage' })).toBeVisible();
  await expect(places.getByRole('button', { name: 'Usage' })).toHaveAttribute('aria-current', 'page');
  await places.getByRole('button', { name: 'Settings' }).click();
  await expect(page.getByRole('heading', { level: 2, name: 'Settings' })).toBeVisible();
  await expect(places.getByRole('button', { name: 'Settings' })).toHaveAttribute('aria-current', 'page');
  expect(await overflow(page)).toBeLessThanOrEqual(0);
});

// UX-14 (DESIGN.md §7): axe on Home, Usage, both Trophies tabs, every Settings tab and every Connected apps tab.
test('axe: Home, Usage, Settings and Connected apps have no WCAG A or AA violations', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByRole('button', { name: 'Stop all bots' })).toBeVisible();
  await expectNoAxeViolations(page, 'home');
  const places = page.getByRole('list', { name: 'Usage, trophies, apps and settings' });
  for (const name of ['Usage', 'Trophies', 'Settings', 'Connected apps']) {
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
