import { expect, test, type Page } from '@playwright/test';
import ar from '../src/i18n/ar.json' with { type: 'json' };

// P2-F1: the galaxy home against the real renderer build, the preload stubbed at the window.majarra
// boundary (as bots.spec.ts and rooms.spec.ts do). Three bots, one room, a bot thread with an
// approval still waiting from before the app opened, and a hook to push run events.

const BOTS = [
  { id: '7b0c1d2e-3f40-4a51-8b62-7c8d9e0f1a01', name: 'General', avatar: 'sky' },
  { id: '7b0c1d2e-3f40-4a51-8b62-7c8d9e0f1a02', name: 'الباحث', avatar: 'oasis' },
  { id: '7b0c1d2e-3f40-4a51-8b62-7c8d9e0f1a03', name: 'Computer operator', avatar: 'rose' },
];
const OPERATOR_THREAD = '3a1d2c4b-5e6f-4a7b-8c9d-0e1f2a3b4c5d';

async function stubPreload(page: Page, { roomCount = 1, costUsd = 0 } = {}): Promise<void> {
  await page.addInitScript(
    ({ seed, operatorThread, roomCount, costUsd }) => {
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
      const rooms = Array.from({ length: roomCount }, (_, i) => ({
        id: `room-${i + 1}`,
        name: i === 0 ? 'فريق البداية' : `Room for a longer project name ${i + 1}`,
        memberIds: [seed[0]?.id, seed[1]?.id],
        leadBotId: seed[0]?.id,
        capDaily: null,
        createdAt: at,
        updatedAt: at,
      }));
      const threads: Record<string, unknown>[] = [
        { id: operatorThread, title: 'Clean the build folder', createdAt: at, updatedAt: at, botId: seed[2]?.id },
      ];
      const calls: { channel: string; payload: Record<string, unknown> }[] = [];
      const listeners = new Set<(p: unknown) => void>();
      const fail = (code: string) => ({ ok: false, error: { code, message: 'Request failed' } });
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
              return { ok: true, data: { rooms } };
            case 'usage.today':
              return { ok: true, data: { costUsd, backgroundCostUsd: 0, tokens: 0, capUsd: null } };
            case 'run.stopAll':
              return { ok: true, data: { stopped: 0 } };
            case 'approval.listPending':
              return {
                ok: true,
                data: {
                  approvals:
                    payload.threadId === operatorThread
                      ? [{ approvalId: 'ap-1', runId: 'run-old', toolCallId: 'tc-1', tool: 'Bash', summary: 'rm -rf build', risk: 'high' }]
                      : [],
                },
              };
            case 'thread.create': {
              const thread = { id: crypto.randomUUID(), title: String(payload.title), createdAt: at, updatedAt: at, ...(payload.botId ? { botId: payload.botId } : {}) };
              threads.push(thread);
              return { ok: true, data: thread };
            }
            case 'thread.send':
              return { ok: true, data: { id: crypto.randomUUID(), threadId: payload.threadId, role: 'user', text: payload.text, createdAt: at } };
            default:
              return fail('NOT_IMPLEMENTED');
          }
        },
        onRunEvent: (listener: (p: unknown) => void) => {
          listeners.add(listener);
          return () => listeners.delete(listener);
        },
      };
      const emit = (p: unknown) => listeners.forEach((l) => l(p));
      Object.assign(window, { majarra: Object.freeze(api), galaxyStub: { calls, emit } });
    },
    { seed: BOTS, operatorThread: OPERATOR_THREAD, roomCount, costUsd },
  );
}

const sky = (page: Page, name = 'سماؤك: أنت وبوتاتك وغرفك') => page.getByRole('main').getByRole('list', { name });
const emit = (page: Page, payload: unknown) =>
  page.evaluate((p) => (window as unknown as { galaxyStub: { emit: (p: unknown) => void } }).galaxyStub.emit(p), payload);
const run = (botId: string, runId: string, type: string, seq: number, threadId = '9b8a7c6d-5e4f-4a3b-8c2d-1e0f9a8b7c6d') => ({
  threadId,
  botId,
  event: { type, text: 'x', runId, seq },
});

test.beforeEach(async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
});

test('Arabic home: a list of planets with their states; arrows in reading order; a planet opens its chat', async ({ page }) => {
  await stubPreload(page);
  await page.goto('/');
  const list = sky(page);
  await expect(page.getByRole('main').getByRole('heading', { level: 2 })).toHaveText('سماؤك');
  // The approval left waiting before the app opened is identified by the planet and its label.
  await expect(list.getByRole('button', { name: 'Computer operator، ينتظرك' })).toBeVisible();
  await expect(page.getByRole('main').getByText('Computer operator ينتظر موافقتك.')).toBeVisible();

  // Live: a room member's run lights its planet, the next member's run flies a comet.
  await emit(page, run(BOTS[0]?.id ?? '', 'r1', 'text_delta', 0));
  await expect(list.getByRole('button', { name: `General، ${ar.botStateWriting}` })).toBeVisible();
  await emit(page, { ...run(BOTS[0]?.id ?? '', 'r1', 'result', 1), event: { type: 'result', status: 'completed', runId: 'r1', seq: 1 } });
  await emit(page, run(BOTS[1]?.id ?? '', 'r2', 'text_delta', 0));
  await expect(page.locator('.galaxy-comet')).toHaveCount(1);
  await expect(list.getByRole('button', { name: `الباحث، ${ar.botStateWriting}` })).toBeVisible();
  await expect(page.locator('.galaxy-comet')).toHaveCount(0, { timeout: 5_000 });

  // One tab stop: Tab from the hold button's neighbour lands on the Sun; arrows go forward with ArrowLeft in Arabic.
  await list.getByRole('button').first().focus();
  await page.keyboard.press('ArrowLeft');
  await expect(list.getByRole('button', { name: 'General، ساكن' })).toBeFocused();
  await page.keyboard.press('ArrowLeft');
  await expect(list.getByRole('button', { name: `الباحث، ${ar.botStateWriting}` })).toBeFocused();
  await page.keyboard.press('ArrowRight');
  await expect(list.getByRole('button', { name: 'General، ساكن' })).toBeFocused();
  await expect(list.locator('button[tabindex="0"]')).toHaveCount(1);

  // Enter: the menu, its first item focused; Enter again starts a chat with that bot.
  await page.keyboard.press('Enter');
  const menu = page.getByRole('menu', { name: /General/ });
  await expect(menu.getByRole('menuitem').first()).toBeFocused();
  await expect(menu.getByRole('menuitem')).toHaveText(['محادثة جديدة مع General', 'عدّل General']);
  await page.keyboard.press('Enter');
  const main = page.getByRole('main');
  await expect(main.getByRole('heading', { level: 2 })).toHaveText('محادثة جديدة مع General');
  const box = main.getByRole('textbox', { name: 'رسالتك' });
  await expect(box).toBeFocused();
  await page.keyboard.type('مرحبا');
  await page.keyboard.press('Enter');
  await expect
    .poll(() => page.evaluate(() => (window as unknown as { galaxyStub: { calls: { channel: string; payload: unknown }[] } }).galaxyStub.calls.find((c) => c.channel === 'thread.create')?.payload))
    .toEqual({ title: 'مرحبا', botId: BOTS[0]?.id });
});

test('English: the palette goes home; a bot with a chat offers to continue it; Escape closes the menu', async ({ page }) => {
  await stubPreload(page);
  await page.goto('/');
  await sky(page).waitFor();
  await page.keyboard.press('Control+KeyK');
  await page.locator('.palette-input').fill('English');
  await page.keyboard.press('Enter');
  await page.getByRole('navigation').getByRole('button', { name: /Clean the build folder/ }).click();
  await expect(sky(page, 'Your sky: you, your bots and your rooms')).toHaveCount(0);
  await page.keyboard.press('Control+KeyK');
  await page.locator('.palette-input').fill('galaxy');
  await page.keyboard.press('Enter');
  const list = sky(page, 'Your sky: you, your bots and your rooms');
  await expect(list.getByRole('button').first()).toBeFocused();
  await page.keyboard.press('End');
  await expect(list.getByRole('button', { name: 'فريق البداية, room with General and الباحث' })).toBeFocused();
  await page.keyboard.press('ArrowLeft');
  const operator = list.getByRole('button', { name: 'Computer operator, Waiting for you' });
  await expect(operator).toBeFocused();
  await page.keyboard.press('Enter');
  const menu = page.getByRole('menu');
  await expect(menu.getByRole('menuitem')).toHaveText(['Continue the last chat', 'New chat with Computer operator', 'Edit Computer operator']);
  await page.keyboard.press('Escape');
  await expect(menu).toHaveCount(0);
  await expect(operator).toBeFocused();
  await page.keyboard.press('Enter');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('main').getByRole('heading', { level: 2 })).toHaveText('Clean the build folder');
});

test('reduced motion: nothing animates, the orbits hold, a hand-off is a still mark', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await stubPreload(page);
  await page.goto('/');
  const list = sky(page);
  await list.waitFor();
  await emit(page, run(BOTS[0]?.id ?? '', 'r1', 'text_delta', 0));
  await emit(page, { ...run(BOTS[0]?.id ?? '', 'r1', 'result', 1), event: { type: 'result', status: 'completed', runId: 'r1', seq: 1 } });
  await emit(page, run(BOTS[1]?.id ?? '', 'r2', 'text_delta', 0));
  await expect(list.getByRole('button', { name: `الباحث، ${ar.botStateWriting}` })).toBeVisible();
  await expect(page.locator('.galaxy-comet[data-still]')).toHaveCount(1);
  const where = () => page.locator('.galaxy-planet').evaluateAll((els) => els.map((e) => (e as HTMLElement).style.cssText).join('|'));
  const before = await where();
  await page.waitForTimeout(1_500);
  expect(await where()).toBe(before);
  const running = await page.evaluate(() =>
    document.getAnimations().filter((a) => a.playState === 'running').map((a) => (a as CSSAnimation).animationName ?? 'script'),
  );
  expect(running).toEqual([]);
  await expect(page.getByRole('button', { name: 'ثبّت السماء' })).toHaveCount(0);
});

test('360 px: the sky fits the column, no sideways scroll, every planet reachable', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 800 });
  await stubPreload(page);
  await page.goto('/');
  const list = sky(page);
  await list.waitFor();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  const box = await page.locator('.galaxy-sky').boundingBox();
  expect(box && box.x >= 0 && box.x + box.width <= 360).toBe(true);
  for (const name of ['General، ساكن', 'الباحث، ساكن', 'Computer operator، ينتظرك']) {
    const b = await list.getByRole('button', { name }).boundingBox();
    expect(b && box && b.x >= box.x && b.x + b.width <= box.x + box.width, name).toBe(true);
  }
});

test('360 px: the usage chip does not extend into the header actions', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 800 });
  await stubPreload(page, { costUsd: 1e18 });
  await page.goto('/');
  const header = page.locator('.topbar');
  await expect(header.locator('[data-signal="waiting"]')).toBeVisible();
  await emit(page, run(BOTS[0]?.id ?? '', 'active', 'text_delta', 0));
  await expect(header.locator('[data-signal="running"]')).toBeVisible();
  await expect(header.locator('.kpi-cost')).toHaveText('$1,000,000,000,000,000,000.00');
  const usage = header.getByRole('button', { name: 'افتح الاستهلاك' });
  const actions = header.locator('.topbar-actions');
  const usageBox = await usage.boundingBox();
  const actionsBox = await actions.boundingBox();
  if (!usageBox || !actionsBox) throw new Error('Expected visible usage and action controls');
  expect(usageBox.x).toBeGreaterThanOrEqual(actionsBox.x + actionsBox.width);
  await header.getByRole('button', { name: 'أوقف كل البوتات' }).click();
  await expect.poll(() => page.evaluate(() =>
    (window as unknown as { galaxyStub: { calls: { channel: string }[] } }).galaxyStub.calls.filter((c) => c.channel === 'run.stopAll').length,
  )).toBe(1);
});

test('360 px: an ordinary total fits in the usage chip', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 800 });
  await stubPreload(page, { costUsd: 3.24 });
  await page.goto('/');
  const cost = page.locator('.topbar .kpi-cost');
  await expect(cost).toHaveText('$3.24');
  expect(await cost.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
});

test('360 px: a long room list cannot cover any planet', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 800 });
  await stubPreload(page, { roomCount: 6 });
  await page.goto('/');
  const list = sky(page);
  await expect(list.locator('.galaxy-room')).toHaveCount(6);
  for (const bot of BOTS) {
    const planet = list.locator(`button[data-bot="${bot.id}"]`);
    await planet.click({ trial: true, timeout: 3_000 });
  }
});
