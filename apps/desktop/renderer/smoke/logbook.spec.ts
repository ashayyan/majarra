import { expect, test, type Page } from '@playwright/test';

/** DESIGN.md F3: the language switch left the title bar; the palette (or Settings) switches it. */
async function toEnglish(page: Page) {
  await expect(page.getByRole('button', { name: 'أوقف كل البوتات' })).toBeVisible();
  await page.keyboard.press('Control+KeyK');
  await page.getByRole('combobox', { name: 'الأوامر' }).fill('English');
  await page.keyboard.press('Enter');
  await expect(page.locator('html')).toHaveAttribute('dir', 'ltr');
}

// P4-F1: the logbook against the real renderer build, the preload stubbed at the window.majarra
// boundary (as galaxy.spec.ts does): three bots, a recorded audit log over four days answered by
// audit.list with its filters and paging, audit.export counted, and hooks to push audit.appended
// and run.event as main would. LOG_SHOTS=<dir> also writes the review screenshots there.

const BOTS = [
  { id: '7b0c1d2e-3f40-4a51-8b62-7c8d9e0f1a01', name: 'General', avatar: 'sky' },
  { id: '7b0c1d2e-3f40-4a51-8b62-7c8d9e0f1a02', name: 'الباحث', avatar: 'oasis' },
  { id: '7b0c1d2e-3f40-4a51-8b62-7c8d9e0f1a03', name: 'Computer operator', avatar: 'rose' },
];
const THREAD = '3a1d2c4b-5e6f-4a7b-8c9d-0e1f2a3b4c5d';

async function stubPreload(page: Page): Promise<void> {
  await page.addInitScript(
    ({ seed, thread }) => {
      const at = '2026-12-10T08:00:00.000Z';
      const [general, researcher, operator] = seed.map((b) => b.id);
      const bots = seed.map((b) => ({
        ...b,
        rolePrompt: '',
        description: '',
        engine: 'claude',
        model: null,
        approvalLevel: 'ask_risky',
        budgetDaily: null,
        tone: null,
        createdAt: at,
        updatedAt: at,
      }));
      const now = new Date();
      const when = (daysAgo: number, h: number, m: number) => {
        const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() - daysAgo, h, m);
        // Today's lines stay in the past, whatever time the spec runs.
        return (d.getTime() > now.getTime() ? new Date(now.getTime() - 60_000) : d).toISOString();
      };
      type Row = [number, number, number, string, string, string | null];
      const rows: Row[] = [
        [3, 9, 12, 'bot_change', 'created: Computer operator', operator ?? null],
        [3, 9, 14, 'secret_put', 'openai', null],
        [2, 10, 31, 'routine_change', 'created: ملخص الصباح', researcher ?? null],
        [1, 9, 0, 'routine_run', 'ملخص الصباح: done (schedule)', researcher ?? null],
        [1, 9, 1, 'tool_call', 'WebSearch: أسعار الشحن الخليج', researcher ?? null],
        [1, 16, 45, 'tool_call', 'Bash: git push https://‹secret:github-token›@github.com/majarra/app', operator ?? null],
        [1, 16, 45, 'approval_decision', 'Bash: denied by timeout', operator ?? null],
        [1, 16, 46, 'run_stop', 'stopped: budget', operator ?? null],
        [0, 0, 5, 'bot_change', 'updated: الباحث (rolePrompt, tone)', researcher ?? null],
        [0, 0, 6, 'tool_call', 'Read: docs/ROADMAP.md', general ?? null],
        [0, 0, 7, 'approval_decision', 'Bash: approved by user', operator ?? null],
        [0, 0, 8, 'secret_delete', 'openai', null],
      ];
      const log = rows.map(([d, h, m, kind, summary, botId], i) => ({
        id: i + 1,
        at: when(d, h, m),
        kind,
        threadId: null,
        runId: null,
        botId,
        roomId: null,
        summary,
      }));
      const calls: { channel: string; payload: Record<string, unknown> }[] = [];
      const runListeners = new Set<(p: unknown) => void>();
      const auditListeners = new Set<(p: unknown) => void>();
      const fail = (code: string) => ({ ok: false, error: { code, message: 'Request failed' } });
      const passes = (e: (typeof log)[number], p: Record<string, unknown>) =>
        (!Array.isArray(p.kinds) || p.kinds.includes(e.kind)) && (p.botId === undefined || e.botId === p.botId);
      const api = {
        channels: [],
        invoke: async (channel: string, payload: Record<string, unknown>) => {
          calls.push({ channel, payload });
          switch (channel) {
            case 'engine.detect':
              return { ok: true, data: { state: 'ready', version: '2.1.0' } };
            case 'thread.list':
              return { ok: true, data: [{ id: thread, title: 'Clean the build folder', createdAt: at, updatedAt: at, botId: operator }] };
            case 'thread.get':
              return { ok: true, data: { id: thread, title: 'Clean the build folder', createdAt: at, updatedAt: at, botId: operator, messages: [] } };
            case 'bot.list':
              return { ok: true, data: { bots } };
            case 'room.list':
              return { ok: true, data: { rooms: [] } };
            case 'audit.list': {
              const before = typeof payload.before === 'number' ? payload.before : Infinity;
              const older = log.filter((e) => e.id < before && passes(e, payload)).reverse();
              const limit = Number(payload.limit);
              return { ok: true, data: { events: older.slice(0, limit), hasMore: older.length > limit } };
            }
            case 'audit.export': {
              const count = log.filter((e) => e.id >= Number(payload.from) && e.id <= Number(payload.through) && passes(e, payload)).length;
              return { ok: true, data: { saved: true, count } };
            }
            default:
              return fail('NOT_IMPLEMENTED');
          }
        },
        onRunEvent: (listener: (p: unknown) => void) => {
          runListeners.add(listener);
          return () => runListeners.delete(listener);
        },
        onAuditAppended: (listener: (p: unknown) => void) => {
          auditListeners.add(listener);
          return () => auditListeners.delete(listener);
        },
      };
      const append = (kind: string, summary: string, botId: string | null) => {
        const entry = { id: log.length + 1, at: new Date().toISOString(), kind, threadId: null, runId: null, botId, roomId: null, summary };
        log.push(entry);
        auditListeners.forEach((l) => l(entry));
      };
      const emitRun = (p: unknown) => runListeners.forEach((l) => l(p));
      Object.assign(window, { majarra: Object.freeze(api), logStub: { calls, append, emitRun, operator } });
    },
    { seed: BOTS, thread: THREAD },
  );
}

const overflow = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
const entries = (page: Page) => page.locator('[data-entry]');

async function openFromPalette(page: Page, query: string) {
  await page.keyboard.press('Control+KeyK');
  await page.getByRole('combobox', { name: /^(الأوامر|Commands)$/ }).fill(query);
  await page.keyboard.press('Enter');
}

async function shot(page: Page, name: string, info: { outputPath: (n: string) => string }) {
  // Let a line that just arrived finish its two steps into place.
  await page.waitForTimeout(500);
  const dir = process.env.LOG_SHOTS;
  await page.screenshot({ path: dir ? `${dir}/${name}` : info.outputPath(name), fullPage: true });
}

/** A live line and a run on the road, as main would push them while the screen is open. */
async function goLive(page: Page) {
  await page.evaluate(() => {
    const stub = (window as unknown as { logStub: { append: (k: string, s: string, b: string | null) => void; emitRun: (p: unknown) => void; operator: string } }).logStub;
    stub.append('tool_call', 'Bash: dir C:\\Users\\me\\Documents\\Majarra', stub.operator);
    stub.emitRun({
      threadId: '3a1d2c4b-5e6f-4a7b-8c9d-0e1f2a3b4c5d',
      event: { runId: 'run-live', seq: 0, type: 'approval_request', approvalId: 'ap', toolCallId: 'tc', tool: 'Bash', summary: 'del /s build', risk: 'high' },
    });
  });
}

test.beforeEach(async ({ page }) => {
  await stubPreload(page);
});

for (const theme of ['dark', 'light'] as const) {
  for (const lang of ['ar', 'en'] as const) {
    test(`logbook ${theme} ${lang} 1280: palette, days, live line and road, filter, save`, async ({ page }, info) => {
      const en = lang === 'en';
      await page.setViewportSize({ width: 1280, height: 860 });
      await page.addInitScript((t) => localStorage.setItem('majarra.theme', t), theme);
      await page.goto('/');
      if (en) await toEnglish(page);
      await expect(page.getByRole('navigation').getByRole('button', { name: /^General/ })).toBeVisible();
      await openFromPalette(page, en ? 'Logbook' : 'السجل');
      await expect(page.getByRole('heading', { level: 2, name: en ? 'Logbook' : 'السجل' })).toBeFocused();
      await expect(entries(page)).toHaveCount(12);
      await expect(page.locator('.logbook-day-title').first()).toHaveText(en ? 'Today' : 'اليوم');
      await expect(page.locator('.run-slot')).toBeHidden();

      await goLive(page);
      await expect(entries(page)).toHaveCount(13);
      await expect(entries(page).first()).toHaveAttribute('data-fresh', 'true');
      await expect(page.getByRole('region', { name: en ? 'On the road now' : 'على الدرب الآن' })).toContainText(
        en ? 'Waiting for your approval: Bash' : 'ينتظر موافقتك: Bash',
      );
      expect(await overflow(page)).toBeLessThanOrEqual(0);
      await shot(page, `log-${theme}-${lang}-1280.png`, info);

      await page.getByRole('button', { name: en ? 'Tools' : 'الأدوات' }).click();
      await expect(entries(page)).toHaveCount(4);
      await page.locator('.logbook-filters').getByRole('button', { name: 'Computer operator' }).click();
      await expect(entries(page)).toHaveCount(2);
      await page.getByRole('button', { name: en ? 'Save a copy' : 'احفظ نسخة' }).click();
      await expect(page.getByText(en ? 'Copy saved: 2 entries.' : 'حفظنا النسخة. السطور: 2.')).toBeVisible();
    });
  }
}

for (const theme of ['dark', 'light'] as const) {
  for (const lang of ['ar', 'en'] as const) {
    test(`logbook ${theme} ${lang} 360 reduced motion: fits, lamp holds still`, async ({ page }, info) => {
      const en = lang === 'en';
      await page.emulateMedia({ reducedMotion: 'reduce' });
      await page.setViewportSize({ width: 360, height: 780 });
      await page.addInitScript((t) => localStorage.setItem('majarra.theme', t), theme);
      await page.goto('/');
      if (en) await toEnglish(page);
      await expect(page.getByRole('textbox')).toBeVisible();
      await openFromPalette(page, 'audit');
      await expect(page.getByRole('heading', { level: 2, name: en ? 'Logbook' : 'السجل' })).toBeVisible();
      await expect(entries(page)).toHaveCount(12);
      await goLive(page);
      await expect(entries(page)).toHaveCount(13);
      expect(await overflow(page)).toBeLessThanOrEqual(0);
      // Reduced motion: the live lamp is shown, still; a line that arrives does not move.
      const lamp = page.locator('.logbook-live-lamp');
      await expect(lamp).toBeVisible();
      expect(await lamp.evaluate((el) => getComputedStyle(el).animationName)).toBe('none');
      expect(await entries(page).first().evaluate((el) => getComputedStyle(el).animationName)).toBe('none');
      await shot(page, `log-${theme}-${lang}-360.png`, info);
    });
  }
}

test('keyboard only: palette by "history", a filter, arrows through entries, Esc back to the message box', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 860 });
  await page.goto('/');
  await expect(page.getByRole('navigation').getByRole('button', { name: /^General/ })).toBeVisible();
  await openFromPalette(page, 'history');
  const title = page.getByRole('heading', { level: 2, name: 'السجل' });
  await expect(title).toBeFocused();
  await expect(entries(page)).toHaveCount(12);
  // Title → back → the kind chips: Everything, then Tools.
  await page.keyboard.press('Tab');
  await expect(page.getByRole('button', { name: 'عد إلى المحادثة' })).toBeFocused();
  await page.keyboard.press('Tab');
  await page.keyboard.press('Tab');
  const tools = page.getByRole('button', { name: 'الأدوات' });
  await expect(tools).toBeFocused();
  expect(await tools.evaluate((el) => getComputedStyle(el).outlineWidth)).toBe('2px');
  await page.keyboard.press('Enter');
  await expect(tools).toHaveAttribute('aria-pressed', 'true');
  await expect(entries(page)).toHaveCount(3);
  // Shift+Tab back to Everything, then on to the list: one stop for the whole list.
  await page.keyboard.press('Shift+Tab');
  await page.keyboard.press('Enter');
  await expect(entries(page)).toHaveCount(12);
  const first = entries(page).first();
  for (let i = 0; i < 20 && !(await first.evaluate((el) => el === document.activeElement)); i += 1) await page.keyboard.press('Tab');
  await expect(first).toBeFocused();
  expect(await first.evaluate((el) => getComputedStyle(el).outlineWidth)).toBe('2px');
  await page.keyboard.press('ArrowDown');
  await expect(entries(page).nth(1)).toBeFocused();
  await page.keyboard.press('End');
  await expect(entries(page).last()).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(page.locator('.logbook')).toHaveCount(0);
  await expect(page.getByRole('textbox', { name: 'رسالتك' })).toBeFocused();
});

test('the run panel offers the logbook quietly, under the steps', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 860 });
  await page.goto('/');
  await page.getByRole('button', { name: /Clean the build folder/ }).click();
  // No run yet: the panel is folded to its strip; opening it shows the hint and the way to the logbook.
  await page.getByRole('button', { name: 'خطوات التشغيل' }).click();
  await page.getByRole('button', { name: 'كل الخطوات السابقة في السجل' }).click();
  await expect(page.getByRole('heading', { level: 2, name: 'السجل' })).toBeFocused();
});
