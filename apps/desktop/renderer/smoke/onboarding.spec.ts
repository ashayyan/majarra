import { expect, test, type Page } from '@playwright/test';
import en from '../src/i18n/en.json' with { type: 'json' };

// P5-F2: the first-run welcome against the real renderer build, with the preload stubbed at the
// window.majarra boundary (as memory.spec.ts does). The stub keeps main's rules: the onboarding
// state is { done, step } and strict, and it outlives a reload (main keeps it in settings.json;
// the stub in localStorage). Keyboard first, 360 px and reduced motion.

const AT = '2026-12-10T08:00:00.000Z';
const bot = (id: string, name: string, avatar: string, rolePrompt: string) => ({
  id,
  name,
  avatar,
  rolePrompt,
  description: '',
  engine: 'claude',
  model: null,
  approvalLevel: 'ask_risky',
  budgetDaily: null,
  tone: null,
  createdAt: AT,
  updatedAt: AT,
});
const TEAM = [
  bot('7b0c1d2e-3f40-4a51-8b62-7c8d9e0f1a01', 'General', 'sky', 'You are General. Help with any task.'),
  bot('7b0c1d2e-3f40-4a51-8b62-7c8d9e0f1a02', 'Researcher', 'oasis', 'You are Researcher. Find, check and summarise information.'),
  bot('7b0c1d2e-3f40-4a51-8b62-7c8d9e0f1a03', 'Computer operator', 'rose', 'You are Computer operator. You carry out tasks step by step.'),
] as const;
const ROOM = 'Starter room';

async function stubPreload(page: Page, start: { done: boolean; step: string } = { done: false, step: 'meet' }) {
  await page.addInitScript(
    ({ start, bots, room }) => {
      const KEY = 'stub.onboarding';
      const saved = localStorage.getItem(KEY);
      let onboarding = saved ? (JSON.parse(saved) as { done: boolean; step: string }) : start;
      const calls: { channel: string; payload: unknown }[] = [];
      const steps = ['meet', 'engine', 'team', 'message'];
      const api = {
        channels: [
          'engine.detect',
          'thread.list',
          'bot.list',
          'room.list',
          'settings.getOnboarding',
          'settings.setOnboarding',
        ],
        invoke: async (channel: string, payload: Record<string, unknown>) => {
          calls.push({ channel, payload });
          switch (channel) {
            case 'engine.detect':
              return { ok: true, data: { state: 'signed_out' } };
            case 'thread.list':
              return { ok: true, data: [] };
            case 'bot.list':
              return { ok: true, data: { bots } };
            case 'room.list':
              return {
                ok: true,
                data: {
                  rooms: [
                    {
                      id: '9c0c1d2e-3f40-4a51-8b62-7c8d9e0f1a01',
                      name: room,
                      memberIds: bots.map((b) => b.id),
                      leadBotId: bots[0]?.id ?? null,
                      capDaily: null,
                      createdAt: '2026-12-10T08:00:00.000Z',
                      updatedAt: '2026-12-10T08:00:00.000Z',
                    },
                  ],
                },
              };
            case 'settings.getOnboarding':
              return { ok: true, data: onboarding };
            case 'settings.setOnboarding': {
              const keys = Object.keys(payload).sort().join(',');
              if (keys !== 'done,step' || typeof payload.done !== 'boolean' || !steps.includes(String(payload.step))) {
                return { ok: false, error: { code: 'INVALID_PAYLOAD', message: 'stub' } };
              }
              onboarding = { done: payload.done, step: String(payload.step) };
              localStorage.setItem(KEY, JSON.stringify(onboarding));
              return { ok: true, data: onboarding };
            }
            default:
              return { ok: false, error: { code: 'NOT_IMPLEMENTED', message: 'stub' } };
          }
        },
        onRunEvent: () => () => {},
      };
      Object.assign(window, { majarra: Object.freeze(api), onboardingStub: { calls, state: () => onboarding } });
    },
    { start, bots: TEAM, room: ROOM },
  );
}

const state = (page: Page) =>
  page.evaluate(() => (window as unknown as { onboardingStub: { state: () => unknown } }).onboardingStub.state());

const WORDS = {
    dialog: en.onbLabel,
    progress: (n: number) => `Step ${n} of 4`,
    titles: [en.onbMeetTitle, en.onbEngineTitle, en.onbTeamTitle, en.onbMessageTitle],
    start: en.onbStart,
    next: en.onbNext,
    finish: en.onbFinish,
    starter: en.onbStarter,
    signIn: en.accSignIn,
    rename: 'Rename Researcher',
    keep: en.onbSkipNo,
    skipIt: en.onbSkipYes,
    composer: 'Your message',
  } as const;

test('a fresh profile walks the four steps by keyboard, then lands in the composer, once', async ({ page }) => {
  await stubPreload(page);
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('/');
  const dialog = page.getByRole('dialog', { name: WORDS.dialog });
  await expect(dialog).toBeVisible();

  for (let i = 0; i < 4; i++) {
    const heading = dialog.getByRole('heading', { level: 2, name: WORDS.titles[i] ?? '' });
    await expect(heading).toBeFocused();
    await expect(dialog.getByText(WORDS.progress(i + 1))).toBeVisible();
    if (i === 1) {
      // The P1-F4 card: the command to copy, never a password field.
      await expect(dialog.getByRole('button', { name: WORDS.signIn })).toBeVisible();
      await expect(dialog.locator('input[type="password"]')).toHaveCount(0);
    }
    if (i === 2) {
      await expect(dialog.getByRole('button', { name: WORDS.rename })).toBeVisible();
      // The room's name is the person's own words: isolated from what is said about it.
      await expect(dialog.locator('.onb-room bdi')).toHaveText(ROOM);
      for (const name of TEAM.map((b) => b.name)) {
        await expect(dialog.locator('bdi.onb-bot-name', { hasText: name })).toHaveCount(1);
      }
    }
    // Tab from the heading through the step to its primary button, then Enter.
    const primary = dialog.getByRole('button', { name: i === 0 ? WORDS.start : i === 3 ? WORDS.finish : WORDS.next });
    for (let tabs = 0; tabs < 20 && !(await primary.evaluate((el) => el === document.activeElement)); tabs++) {
      await page.keyboard.press('Tab');
    }
    await expect(primary).toBeFocused();
    await page.keyboard.press('Enter');
  }

  await expect(dialog).toHaveCount(0);
  const box = page.getByRole('textbox', { name: WORDS.composer });
  await expect(box).toBeFocused();
  await expect(box).toHaveValue(WORDS.starter);
  expect(await state(page)).toEqual({ done: true, step: 'message' });

  await page.reload();
  await expect(page.getByRole('navigation').first()).toBeVisible();
  await expect(page.getByRole('dialog', { name: WORDS.dialog })).toHaveCount(0);
});

test('closed mid-way it resumes there; Escape asks, Skip it ends it', async ({ page }) => {
  await stubPreload(page);
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('/');
  const dialog = page.getByRole('dialog', { name: WORDS.dialog });
  await dialog.getByRole('button', { name: WORDS.start }).click();
  await dialog.getByRole('button', { name: WORDS.next }).click();
  await expect(dialog.getByRole('heading', { level: 2, name: WORDS.titles[2] ?? '' })).toBeFocused();

  await page.reload();
  await expect(dialog.getByRole('heading', { level: 2, name: WORDS.titles[2] ?? '' })).toBeFocused();
  await expect(dialog.getByText(WORDS.progress(3))).toBeVisible();

  await page.keyboard.press('Escape');
  await expect(dialog.getByRole('button', { name: WORDS.keep })).toBeFocused();
  await page.keyboard.press('Tab');
  await page.keyboard.press('Enter');
  await expect(dialog).toHaveCount(0);
  expect(await state(page)).toEqual({ done: true, step: 'team' });
});

test('360 px with reduced motion: one column, no sideways scroll, the sky holds still', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await stubPreload(page);
  await page.setViewportSize({ width: 360, height: 800 });
  await page.goto('/');
  const dialog = page.getByRole('dialog', { name: WORDS.dialog });
  await expect(dialog).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await dialog.getByRole('button', { name: WORDS.start }).click();
  await expect(dialog.getByText(WORDS.progress(2))).toBeVisible();
  await dialog.getByRole('button', { name: WORDS.next }).click();
  // Three bots in the sky, each at its place from the first frame.
  await expect(page.locator('.onb-planet')).toHaveCount(TEAM.length);
  for (const part of ['.onb-planet-in', '.onb-title']) {
    expect(await page.locator(part).first().evaluate((el) => getComputedStyle(el).animationName)).toBe('none');
  }
  const places = () => page.locator('.onb-planet').evaluateAll((els) => els.map((el) => getComputedStyle(el).transform));
  const first = await places();
  await page.waitForTimeout(1200);
  expect(await places()).toEqual(first);
});

test('a short window, such as 200 percent zoom: the words have the room, not the sky', async ({ page }) => {
  await stubPreload(page);
  await page.setViewportSize({ width: 640, height: 360 });
  await page.goto('/');
  const dialog = page.getByRole('dialog', { name: WORDS.dialog });
  await expect(dialog).toBeVisible();
  await expect(page.locator('.onb-sky')).toHaveCSS('display', 'none');
  // What the step says is above the buttons, not under them.
  const clear = async (sel: string) => {
    const [part, nav] = [await dialog.locator(sel).first().boundingBox(), await dialog.locator('.onb-nav').boundingBox()];
    expect((part?.y ?? 999) + (part?.height ?? 0), sel).toBeLessThanOrEqual((nav?.y ?? 0) + 1);
  };
  await clear('.onb-lead');
  await clear('.onb-aside');
  await dialog.getByRole('button', { name: WORDS.start }).click();
  await clear('.onb-lead');
  await clear('.engine-top');
  await dialog.getByRole('button', { name: WORDS.next }).click();
  await expect(dialog.locator('.onb-bot').first()).toBeVisible();
  await clear('.onb-bot');
});

test("360 px: the last step's words and buttons keep equal inline margins", async ({ page }) => {
  await stubPreload(page, { done: false, step: 'message' });
  await page.setViewportSize({ width: 360, height: 800 });
  await page.goto('/');
  const dialog = page.getByRole('dialog', { name: WORDS.dialog });
  await expect(dialog.getByRole('button', { name: WORDS.finish })).toBeVisible();
  const margins = await page.evaluate(() => {
    const width = document.documentElement.clientWidth;
    return ['.onb-title', '.onb-starter', '.onb-step > .onb-aside'].map((sel) => {
      const r = document.querySelector(sel)?.getBoundingClientRect();
      return r ? [Math.round(r.left), Math.round(width - r.right)] : [-1, -2];
    });
  });
  for (const [start, end] of margins) {
    expect(start).toBeGreaterThanOrEqual(16);
    expect(Math.abs((start ?? 0) - (end ?? 0))).toBeLessThanOrEqual(1);
  }
});

test('Show the welcome again from the palette opens step 1 after it was done', async ({ page }) => {
  await stubPreload(page, { done: true, step: 'message' });
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('/');
  await expect(page.getByRole('navigation').first()).toBeVisible();
  await page.keyboard.press('Control+k');
  await page.keyboard.type('welcome');
  await page.keyboard.press('Enter');
  const dialog = page.getByRole('dialog', { name: WORDS.dialog });
  await expect(dialog.getByRole('heading', { level: 2, name: WORDS.titles[0] ?? '' })).toBeFocused();
  expect(await state(page)).toEqual({ done: false, step: 'meet' });
});
