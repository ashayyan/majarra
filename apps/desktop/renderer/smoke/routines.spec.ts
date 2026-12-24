import { expect, test, type Locator, type Page } from '@playwright/test';
import { expectNoAxeViolations } from './axe';
import { side } from './side';

// P5-F4: routines against the real renderer build, the preload stubbed at the window.majarra
// boundary (as rooms.spec.ts does). routine.parseSchedule knows a small grammar here (main reads
// many more forms): "every day at 9am", "every 2 hours"; anything else is
// SCHEDULE_NOT_UNDERSTOOD; both readings carry the next three runs, as main sends them.
// routine.previewSchedule reads a stored schedule back. routine.create keeps the routine and answers a next run time.

const BOTS = [
  { id: '7b0c1d2e-3f40-4a51-8b62-7c8d9e0f1a01', name: 'General', avatar: 'sky' },
  { id: '7b0c1d2e-3f40-4a51-8b62-7c8d9e0f1a02', name: 'Researcher', avatar: 'oasis' },
];

async function stubPreload(page: Page): Promise<void> {
  await page.addInitScript(
    ({ seed }) => {
      const at = '2026-12-10T08:00:00.000Z';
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
      const routines: Record<string, unknown>[] = [];
      const threads: { id: string; title: string; createdAt: string; updatedAt: string }[] = [];
      const calls: { channel: string; payload: Record<string, unknown> }[] = [];
      const fired = new Set<(p: unknown) => void>();
      const fail = (code: string) => ({ ok: false, error: { code, message: 'Request failed' } });
      const daily = { schedule: { kind: 'cron', expr: '0 9 * * *' }, echo: 'Every day at 9:00 AM' };
      const twoHours = { schedule: { kind: 'interval', minutes: 120 }, echo: 'Every 2 hours' };
      const parse = (text: string) => {
        const t = text.trim().toLowerCase();
        if (/^every day at 9 ?am$/.test(t)) return daily;
        if (/^every 2 hours$/.test(t)) return twoHours;
        return null;
      };
      const nextRun = (schedule: { kind: string; minutes?: number }) => {
        const d = new Date();
        if (schedule.kind === 'interval') return new Date(d.getTime() + (schedule.minutes ?? 60) * 60_000).toISOString();
        d.setHours(9, 0, 0, 0);
        if (d.getTime() <= Date.now()) d.setDate(d.getDate() + 1);
        return d.toISOString();
      };
      // Main answers the next three runs with every reading (the renderer does no schedule maths).
      const nextRuns = (schedule: { kind: string; minutes?: number }) => {
        const first = Date.parse(nextRun(schedule));
        const step = schedule.kind === 'interval' ? (schedule.minutes ?? 60) * 60_000 : 86_400_000;
        return [0, 1, 2].map((i) => new Date(first + i * step).toISOString());
      };
      const api = {
        channels: [],
        invoke: async (channel: string, payload: Record<string, unknown>) => {
          calls.push({ channel, payload });
          switch (channel) {
            case 'engine.detect':
              return { ok: true, data: { state: 'ready', version: '2.1.0' } };
            case 'thread.list':
              return { ok: true, data: threads };
            case 'bot.list':
              return { ok: true, data: { bots } };
            case 'room.list':
              return { ok: true, data: { rooms: [] } };
            case 'routine.list':
              return { ok: true, data: { routines } };
            case 'routine.parseSchedule': {
              const hit = parse(String(payload.text));
              return hit ? { ok: true, data: { ...hit, nextRuns: nextRuns(hit.schedule) } } : fail('SCHEDULE_NOT_UNDERSTOOD');
            }
            case 'routine.previewSchedule': {
              const schedule = payload.schedule as { kind: string; expr?: string; minutes?: number };
              const known = [daily, twoHours].find((k) => JSON.stringify(k.schedule) === JSON.stringify(schedule));
              return known ? { ok: true, data: { ...known, nextRuns: nextRuns(known.schedule) } } : fail('SCHEDULE_NOT_UNDERSTOOD');
            }
            case 'routine.create': {
              const schedule = payload.schedule as { kind: string; minutes?: number };
              const routine = {
                id: crypto.randomUUID(),
                name: String(payload.name).trim(),
                botId: (payload.botId as string | undefined) ?? null,
                roomId: (payload.roomId as string | undefined) ?? null,
                prompt: String(payload.prompt),
                schedule,
                timezone: (payload.timezone as string | undefined) ?? 'Asia/Riyadh',
                enabled: (payload.enabled as boolean | undefined) ?? true,
                capDaily: (payload.capDaily as number | null | undefined) ?? null,
                catchUp: (payload.catchUp as string | undefined) ?? 'run_once',
                threadMode: (payload.threadMode as string | undefined) ?? 'same',
                notify: (payload.notify as boolean | undefined) ?? true,
                threadId: null,
                lastRunAt: null,
                lastStatus: null,
                nextRunAt: nextRun(schedule),
                createdAt: at,
                updatedAt: at,
              };
              routines.push(routine);
              return { ok: true, data: routine };
            }
            default:
              return fail('NOT_IMPLEMENTED');
          }
        },
        onRunEvent: () => () => undefined,
        onRoutineFired: (listener: (p: unknown) => void) => {
          fired.add(listener);
          return () => fired.delete(listener);
        },
      };
      const emit = (payload: unknown) => {
        for (const l of fired) l(payload);
      };
      Object.assign(window, { majarra: Object.freeze(api), routineStub: { routines, calls, emit } });
    },
    { seed: BOTS },
  );
}

type Stub = { routines: Record<string, unknown>[]; calls: { channel: string; payload: Record<string, unknown> }[] };
const stub = (page: Page) => page.evaluate(() => (window as unknown as { routineStub: Stub }).routineStub);
/** The routines screen, opened from the sidebar. */
async function routinesScreen(page: Page) {
  await side(page).getByRole('button', { name: 'Routines', exact: true }).click();
  return page.getByRole('main').getByRole('region', { name: 'Routines' });
}

async function palette(page: Page, query: string) {
  await page.keyboard.press('Control+KeyK');
  await page.getByRole('combobox', { name: 'Commands' }).fill(query);
  await page.keyboard.press('Enter');
}

/** Tab (keyboard only) until the target has focus; fails after 40 presses. */
async function tabTo(page: Page, target: Locator) {
  for (let i = 0; i < 40; i++) {
    await page.keyboard.press('Tab');
    if (await target.evaluate((el) => el === document.activeElement)) return;
  }
  throw new Error('Tab never reached the target');
}

test.beforeEach(async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
});

test('keyboard only: create a routine from one sentence; it shows on the routines screen', async ({ page }) => {
  // The screen says "in 57 minutes" when the next 9:00 is under an hour away, so fix the clock at
  // 5:00 local: the next run is then shown by its time on every run of the test.
  await page.clock.setFixedTime(new Date('2026-06-01T05:00:00'));
  await stubPreload(page);
  await page.goto('/');
  const region = await routinesScreen(page);
  await expect(region.getByText('No routines yet.', { exact: false })).toBeVisible();
  await expectNoAxeViolations(page, 'routines');
  // New routine from the palette, by keyboard.
  await palette(page, 'New routine');
  const dialog = page.getByRole('dialog', { name: 'Set a new comet going' });
  await expect(dialog.getByRole('textbox', { name: 'Name' })).toBeFocused();
  await page.keyboard.type('Morning summary');

  // The target: Tab into the radios, arrow to Researcher.
  await page.keyboard.press('Tab');
  await expect(dialog.getByRole('radio', { name: 'General' })).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await expect(dialog.getByRole('radio', { name: 'Researcher' })).toBeChecked();
  await page.keyboard.press('Tab');
  await expect(dialog.getByRole('textbox', { name: 'The message' })).toBeFocused();
  await page.keyboard.type('Summarise the technology news.');
  await page.keyboard.press('Tab');
  const when = dialog.getByRole('textbox', { name: 'When it runs' });
  await expect(when).toBeFocused();

  // A sentence it can't read: the error and three examples; picking one reads it.
  await page.keyboard.type('after dinner');
  await expect(dialog.getByText("I couldn't read that as a time. Try one like these:")).toBeVisible();
  const examples = dialog.getByRole('group', { name: 'Examples you can pick' }).getByRole('button');
  await expect(examples).toHaveText(['every day at 9am', 'every weekday at 7pm', 'every 2 hours']);
  await page.keyboard.press('Tab');
  await expect(examples.first()).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(when).toHaveValue('every day at 9am');
  const echo = dialog.getByRole('status').filter({ hasText: 'Understood:' });
  await expect(echo).toContainText('Every day at 9:00 AM');
  await expect(dialog.locator('.routine-next-item')).toHaveCount(3);
  await expect(dialog.getByText('Routines run only while this PC is on and Majarra is running. To keep them going with the window closed, turn on “Keep working when the window is closed” in Settings.')).toBeVisible();

  await tabTo(page, dialog.getByRole('button', { name: 'Create routine' }));
  await page.keyboard.press('Enter');
  await expect(dialog).toHaveCount(0);
  await expect(region.getByRole('status')).toHaveText("Created Morning summary. It's a comet on its orbit in your sky now.");
  const row = region.getByRole('button', { name: 'Morning summary, routine: edit' });
  await expect(row).toBeVisible();
  await expect(row).toContainText('Researcher');
  await expect(row).toContainText(/at 9:00/);
  expect((await stub(page)).routines).toMatchObject([
    { name: 'Morning summary', botId: BOTS[1]?.id, prompt: 'Summarise the technology news.', schedule: { kind: 'cron', expr: '0 9 * * *' } },
  ]);
});

test('a sentence echoes, Advanced sets the thread mode; a fired notice explains', async ({ page }) => {
  await stubPreload(page);
  await page.goto('/');
  const region = await routinesScreen(page);
  await region.getByRole('button', { name: 'New routine' }).click();
  const dialog = page.getByRole('dialog', { name: 'Set a new comet going' });
  await page.keyboard.type('Server check');
  await dialog.getByRole('radio', { name: 'General' }).check();
  await dialog.getByRole('textbox', { name: 'The message' }).fill('Is the build server up?');
  await dialog.getByRole('textbox', { name: 'When it runs' }).fill('every 2 hours');
  await expect(dialog.getByRole('status').filter({ hasText: 'Understood:' })).toContainText('Every 2 hours');
  await dialog.getByRole('button', { name: 'Advanced' }).click();
  await expect(dialog.getByRole('button', { name: 'Advanced' })).toHaveAttribute('aria-expanded', 'true');
  await expect(dialog.getByRole('radio', { name: /Run it once/ })).toBeChecked();
  await dialog.getByRole('radio', { name: /A new chat each time/ }).check();
  await dialog.getByRole('button', { name: 'Create routine' }).click();
  await expect(dialog).toHaveCount(0);
  await expect(region.getByRole('button', { name: 'Server check, routine: edit' })).toContainText(/in (1 hour|2 hours|\d+ minutes)|today at|tomorrow at/);
  expect((await stub(page)).routines).toMatchObject([{ name: 'Server check', schedule: { kind: 'interval', minutes: 120 }, threadMode: 'new' }]);

  await page.evaluate(() =>
    (window as unknown as { routineStub: { emit: (p: unknown) => void } }).routineStub.emit({
      routineId: '7b0c1d2e-3f40-4a51-8b62-7c8d9e0f1c09',
      name: 'Server check',
      trigger: 'schedule',
      status: 'refused',
      threadId: null,
      runId: null,
      code: 'BOT_BUDGET_REACHED',
      at: new Date().toISOString(),
    }),
  );
  const notices = page.getByRole('region', { name: 'Routine notices' });
  await expect(notices).toContainText("Server check didn't run.");
  await expect(notices).toContainText('Its bot reached its daily budget.');
  await notices.getByRole('button', { name: 'Dismiss Server check' }).click();
  await expect(notices).toHaveCount(0);
});

test('360px, reduced motion: the editor takes the window, holds still, Tab stays inside', async ({ page }) => {
  await stubPreload(page);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.setViewportSize({ width: 360, height: 800 });
  await page.goto('/');
  // The app starts after the page's load event: wait for the shell, as the other tests here do.
  await page.locator('.title-bar [data-menu]').waitFor();
  await palette(page, 'New routine');
  const dialog = page.getByRole('dialog', { name: 'Set a new comet going' });
  await expect(dialog).toBeVisible();
  expect((await dialog.boundingBox())?.width).toBe(360);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(360);
  expect(await dialog.evaluate((el) => getComputedStyle(el).animationName)).toBe('none');
  await dialog.getByRole('button', { name: 'Advanced' }).click();
  for (let i = 0; i < 40; i++) {
    await page.keyboard.press('Tab');
    expect(await dialog.evaluate((el) => el.contains(document.activeElement))).toBe(true);
  }
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(360);
});
