import { expect, test, type Page } from '@playwright/test';
import en from '../src/i18n/en.json' with { type: 'json' };
import { expectNoAxeViolations } from './axe';

// P2-F1: the galaxy home against the real renderer build, the preload stubbed at the window.majarra
// boundary (as bots.spec.ts and rooms.spec.ts do). Three bots, one room, a bot thread with an
// approval still waiting from before the app opened, and a hook to push run events.

const BOTS = [
  { id: '7b0c1d2e-3f40-4a51-8b62-7c8d9e0f1a01', name: 'General', avatar: 'sky' },
  { id: '7b0c1d2e-3f40-4a51-8b62-7c8d9e0f1a02', name: 'Researcher', avatar: 'oasis' },
  { id: '7b0c1d2e-3f40-4a51-8b62-7c8d9e0f1a03', name: 'Computer operator', avatar: 'rose' },
];
const OPERATOR_THREAD = '3a1d2c4b-5e6f-4a7b-8c9d-0e1f2a3b4c5d';

async function stubPreload(page: Page): Promise<void> {
  await page.addInitScript(
    ({ seed, operatorThread }) => {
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
      const rooms = [
        { id: 'room-1', name: 'Starter room', memberIds: [seed[0]?.id, seed[1]?.id], leadBotId: seed[0]?.id, capDaily: null, createdAt: at, updatedAt: at },
      ];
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
    { seed: BOTS, operatorThread: OPERATOR_THREAD },
  );
}

const sky = (page: Page) => page.getByRole('main').getByRole('list', { name: en.galaxySkyLabel });
const more = (page: Page) => page.getByRole('button', { name: en.galaxyMore });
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

test('home: a list of planets with their states; arrows in reading order; a planet opens its chat', async ({ page }) => {
  await stubPreload(page);
  await page.goto('/');
  const list = sky(page);
  await expect(page.getByRole('main').getByRole('heading', { level: 2 })).toHaveText(en.galaxyHomeTitle);
  // The approval left waiting before the app opened shows as a gold ring, said in words, and under the composer.
  await expect(list.getByRole('button', { name: 'Computer operator, Needs you' })).toBeVisible();
  const asks = page.getByRole('main').getByRole('region', { name: en.sideNeedsYou });
  await expect(asks.getByRole('button', { name: /Computer operator: Wants to run rm -rf build/ })).toBeVisible();

  // Live: a room member's run lights its planet, the next member's run flies a comet.
  await emit(page, run(BOTS[0]?.id ?? '', 'r1', 'text_delta', 0));
  await expect(list.getByRole('button', { name: 'General, Working' })).toBeVisible();
  await emit(page, { ...run(BOTS[0]?.id ?? '', 'r1', 'result', 1), event: { type: 'result', status: 'completed', runId: 'r1', seq: 1 } });
  await emit(page, run(BOTS[1]?.id ?? '', 'r2', 'text_delta', 0));
  await expect(page.locator('.galaxy-comet')).toHaveCount(1);
  await expect(list.getByRole('button', { name: 'Researcher, Working' })).toBeVisible();
  await expect(page.locator('.galaxy-comet')).toHaveCount(0, { timeout: 5_000 });
  // One bot works and one waits: the words under their planets are part of their names.
  await expectNoAxeViolations(page, 'home with bots at work');

  // One tab stop; arrows go forward with ArrowRight.
  await list.getByRole('button').first().focus();
  await page.keyboard.press('ArrowRight');
  await expect(list.getByRole('button', { name: 'General, Idle' })).toBeFocused();
  await page.keyboard.press('ArrowRight');
  await expect(list.getByRole('button', { name: 'Researcher, Working' })).toBeFocused();
  await page.keyboard.press('ArrowLeft');
  await expect(list.getByRole('button', { name: 'General, Idle' })).toBeFocused();
  await expect(list.locator('button[tabindex="0"]')).toHaveCount(1);

  // Alt and Down: the menu, its first item focused; Enter starts a chat with that bot.
  await page.keyboard.press('Alt+ArrowDown');
  const menu = page.getByRole('menu', { name: /General/ });
  await expect(menu.getByRole('menuitem').first()).toBeFocused();
  await expect(menu.getByRole('menuitem')).toHaveText(['New chat with General', 'Edit General']);
  await page.keyboard.press('Enter');
  const main = page.getByRole('main');
  await expect(main.getByRole('heading', { level: 2 })).toHaveText('New chat with General');
  const box = main.getByRole('textbox', { name: 'Your message' });
  await expect(box).toBeFocused();
  await page.keyboard.type('hello');
  await page.keyboard.press('Enter');
  await expect
    .poll(() => page.evaluate(() => (window as unknown as { galaxyStub: { calls: { channel: string; payload: unknown }[] } }).galaxyStub.calls.find((c) => c.channel === 'thread.create')?.payload))
    .toEqual({ title: 'hello', botId: BOTS[0]?.id });
});

test('the palette goes home; a planet opens its bot’s chat; Escape closes its menu', async ({ page }) => {
  await stubPreload(page);
  await page.goto('/');
  await sky(page).waitFor();
  await page.getByRole('navigation').getByRole('list', { name: 'Recent' }).getByRole('button', { name: /^Clean the build folder/ }).click();
  await expect(sky(page)).toHaveCount(0);
  await page.keyboard.press('Control+KeyK');
  await page.locator('.palette-input').fill('galaxy');
  await page.keyboard.press('Enter');
  const list = sky(page);
  await expect(list.getByRole('button').first()).toBeFocused();
  await page.keyboard.press('End');
  const operator = list.getByRole('button', { name: 'Computer operator, Needs you' });
  await expect(operator).toBeFocused();
  await page.keyboard.press('Alt+ArrowDown');
  const menu = page.getByRole('menu');
  await expect(menu.getByRole('menuitem')).toHaveText([en.galaxyContinue, 'New chat with Computer operator', 'Edit Computer operator']);
  await expectNoAxeViolations(page, 'a planet’s menu');
  await page.keyboard.press('Escape');
  await expect(menu).toHaveCount(0);
  await expect(operator).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('main').getByRole('heading', { level: 2 })).toHaveText('Clean the build folder');
});

test('More: a room’s line shows at its item, and the planets stay where they are when the person keeps them still', async ({ page }) => {
  await stubPreload(page);
  await page.goto('/');
  await sky(page).waitFor();
  await more(page).click();
  const menu = page.getByRole('menu', { name: en.galaxyMore });
  await menu.getByRole('menuitem', { name: 'Starter room, room with General and Researcher' }).focus();
  await expect(page.locator('.galaxy-link')).toHaveCount(1);
  await expectNoAxeViolations(page, 'the menu of Home');
  await menu.getByRole('menuitemcheckbox', { name: en.galaxyHold }).click();
  await expect(more(page)).toBeFocused();
  const where = () => page.locator('.galaxy-planet').first().evaluate((el) => (el as HTMLElement).style.cssText);
  const before = await where();
  await page.waitForTimeout(1_500);
  expect(await where()).toBe(before);
  await more(page).click();
  await menu.getByRole('menuitem', { name: /^Starter room/ }).click();
  await expect(page.getByRole('main').getByRole('heading', { level: 2 })).toHaveText('New chat in Starter room');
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
  await expect(list.getByRole('button', { name: 'Researcher, Working' })).toBeVisible();
  await expect(page.locator('.galaxy-comet[data-still]')).toHaveCount(1);
  const where = () => page.locator('.galaxy-planet').evaluateAll((els) => els.map((e) => (e as HTMLElement).style.cssText).join('|'));
  const before = await where();
  await page.waitForTimeout(1_500);
  expect(await where()).toBe(before);
  const running = await page.evaluate(() =>
    document.getAnimations().filter((a) => a.playState === 'running').map((a) => (a as CSSAnimation).animationName ?? 'script'),
  );
  expect(running).toEqual([]);
  await more(page).click();
  await expect(page.getByRole('menuitem').first()).toBeVisible();
  await expect(page.getByRole('menuitemcheckbox')).toHaveCount(0);
});

/** What is drawn of the sky, as boxes on the page: discs, names, states and "You". */
const drawn = (page: Page) =>
  page.evaluate(() => {
    const at = (el: Element, k = 1) => {
      const r = el.getBoundingClientRect();
      const cut = (r.width * (1 - k)) / 2;
      return { what: `${el.className} ${el.textContent}`, x: r.x + cut, y: r.y + cut, r: r.right - cut, b: r.bottom - cut, own: el.closest('li') };
    };
    const boxes = [
      ...[...document.querySelectorAll('.galaxy-planet-art')].map((el) => at(el, 2 / 3)),
      ...[...document.querySelectorAll('.galaxy-planet-name, .galaxy-planet-state, .galaxy-sun-name, .galaxy-sun .sun')].map((el) => at(el)),
    ];
    const clash = [];
    for (const [i, a] of boxes.entries())
      for (const b of boxes.slice(i + 1)) if (a.own !== b.own && a.x < b.r && b.x < a.r && a.y < b.b && b.y < a.b) clash.push(`${a.what} and ${b.what}`);
    return { count: boxes.length, clash };
  });

for (const [width, height] of [[360, 740], [768, 900], [1280, 500], [1440, 900]] as const) {
  test(`${width} by ${height}: nothing in the sky covers a name, as the page is really drawn`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await stubPreload(page);
    await page.goto('/');
    await sky(page).waitFor();
    for (let i = 0; i < 4; i++) {
      const { count, clash } = await drawn(page);
      expect(count).toBe(BOTS.length * 3 + 2);
      expect(clash).toEqual([]);
      await page.waitForTimeout(700);
    }
  });
}

test('360 px: the sky fits the column, no sideways scroll, every planet reachable', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 800 });
  await stubPreload(page);
  await page.goto('/');
  const list = sky(page);
  await list.waitFor();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  const box = await page.locator('.galaxy-sky').boundingBox();
  expect(box && box.x >= 0 && box.x + box.width <= 360).toBe(true);
  for (const name of ['General, Idle', 'Researcher, Idle', 'Computer operator, Needs you']) {
    const b = await list.getByRole('button', { name }).boundingBox();
    expect(b && box && b.x >= box.x && b.x + b.width <= box.x + box.width, name).toBe(true);
  }
});
