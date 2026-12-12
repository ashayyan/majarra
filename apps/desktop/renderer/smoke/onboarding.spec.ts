import { expect, test, type Page } from '@playwright/test';

// P5-F2: the first-run welcome against the real renderer build, with the preload stubbed at the
// window.majarra boundary (as memory.spec.ts does). The stub keeps main's rules: the onboarding
// state is { done, step } and strict, and it outlives a reload (main keeps it in settings.json;
// the stub in localStorage). Both languages, keyboard first, 360 px and reduced motion.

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
const TEAM = {
  en: [
    bot('7b0c1d2e-3f40-4a51-8b62-7c8d9e0f1a01', 'General', 'sky', 'You are General. Help with any task.'),
    bot('7b0c1d2e-3f40-4a51-8b62-7c8d9e0f1a02', 'Researcher', 'oasis', 'You are Researcher. Find, check and summarise information.'),
    bot('7b0c1d2e-3f40-4a51-8b62-7c8d9e0f1a03', 'Computer operator', 'rose', 'You are Computer operator. You carry out tasks step by step.'),
  ],
  ar: [
    bot('7b0c1d2e-3f40-4a51-8b62-7c8d9e0f1a01', 'العام', 'sky', 'أنت «العام». ساعد في أي مهمة.'),
    bot('7b0c1d2e-3f40-4a51-8b62-7c8d9e0f1a02', 'الباحث', 'oasis', 'أنت «الباحث». ابحث عن المعلومات وتحقّق منها ولخّصها.'),
    bot('7b0c1d2e-3f40-4a51-8b62-7c8d9e0f1a03', 'مشغّل الحاسوب', 'rose', 'أنت «مشغّل الحاسوب». تنفّذ المهام خطوة بخطوة.'),
  ],
} as const;
const ROOM = { en: 'Starter team', ar: 'فريق البداية' } as const;

type Locale = 'ar' | 'en';

async function stubPreload(page: Page, locale: Locale, start: { done: boolean; step: string } = { done: false, step: 'meet' }) {
  await page.addInitScript(
    ({ locale, start, bots, room }) => {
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
          'settings.getLocale',
          'settings.setLocale',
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
            case 'settings.getLocale':
              return { ok: true, data: { locale } };
            case 'settings.setLocale':
              return { ok: true, data: payload };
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
    { locale, start, bots: TEAM[locale], room: ROOM[locale] },
  );
}

const state = (page: Page) =>
  page.evaluate(() => (window as unknown as { onboardingStub: { state: () => unknown } }).onboardingStub.state());

const WORDS = {
  en: {
    dialog: 'Welcome to Majarra',
    progress: (n: number) => `Step ${n} of 4`,
    titles: ['Suhail will guide you', 'Connect your engine', 'Your team', 'Your first message'],
    start: 'Start',
    next: 'Next',
    finish: 'Start writing',
    starter: 'Tidy my Downloads folder and send me a summary',
    copy: 'Copy the command',
    rename: 'Rename Researcher',
    keep: 'Keep going',
    skipIt: 'Skip it',
    composer: 'Your message',
    dir: 'ltr',
  },
  ar: {
    dialog: 'أهلًا بك في مجرة',
    progress: (n: number) => `الخطوة ${n} من 4`,
    titles: ['سهيل يدلّك على الطريق', 'اربط المحرك', 'فريقك', 'رسالتك الأولى'],
    start: 'ابدأ',
    next: 'التالي',
    finish: 'ابدأ الكتابة',
    starter: 'رتّب ملفات مجلد التنزيلات، وأرسل لي ملخصًا.',
    copy: 'انسخ الأمر',
    rename: 'غيّر اسم الباحث',
    keep: 'تابع',
    skipIt: 'تخطَّه',
    composer: 'رسالتك',
    dir: 'rtl',
  },
} as const;

for (const locale of ['ar', 'en'] as const) {
  const w = WORDS[locale];

  test(`${locale}: a fresh profile walks the four steps by keyboard, then lands in the composer, once`, async ({ page }) => {
    await stubPreload(page, locale);
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto('/');
    const dialog = page.getByRole('dialog', { name: w.dialog });
    await expect(dialog).toBeVisible();
    await expect(page.locator('html')).toHaveAttribute('dir', w.dir);

    for (let i = 0; i < 4; i++) {
      const heading = dialog.getByRole('heading', { level: 2, name: w.titles[i] ?? '' });
      await expect(heading).toBeFocused();
      await expect(dialog.getByText(w.progress(i + 1))).toBeVisible();
      if (i === 1) {
        // The P1-F4 card: the command to copy, never a password field.
        await expect(dialog.getByRole('button', { name: w.copy })).toBeVisible();
        await expect(dialog.locator('input[type="password"]')).toHaveCount(0);
      }
      if (i === 2) {
        await expect(dialog.getByRole('button', { name: w.rename })).toBeVisible();
        // The room's name is user data: isolated from the label so the colon stays with the label.
        await expect(dialog.locator('.onb-room bdi')).toHaveText(ROOM[locale]);
        for (const name of TEAM[locale].map((b) => b.name)) {
          await expect(dialog.locator('bdi.onb-bot-name', { hasText: name })).toHaveCount(1);
        }
      }
      // Tab from the heading through the step to its primary button, then Enter.
      const primary = dialog.getByRole('button', { name: i === 0 ? w.start : i === 3 ? w.finish : w.next });
      for (let tabs = 0; tabs < 20 && !(await primary.evaluate((el) => el === document.activeElement)); tabs++) {
        await page.keyboard.press('Tab');
      }
      await expect(primary).toBeFocused();
      await page.keyboard.press('Enter');
    }

    await expect(dialog).toHaveCount(0);
    const box = page.getByRole('textbox', { name: w.composer });
    await expect(box).toBeFocused();
    await expect(box).toHaveValue(w.starter);
    expect(await state(page)).toEqual({ done: true, step: 'message' });

    await page.reload();
    await expect(page.getByRole('navigation').first()).toBeVisible();
    await expect(page.getByRole('dialog', { name: w.dialog })).toHaveCount(0);
  });

  test(`${locale}: closed mid-way it resumes there; Escape asks, Skip it ends it`, async ({ page }) => {
    await stubPreload(page, locale);
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto('/');
    const dialog = page.getByRole('dialog', { name: w.dialog });
    await dialog.getByRole('button', { name: w.start }).click();
    await dialog.getByRole('button', { name: w.next }).click();
    await expect(dialog.getByRole('heading', { level: 2, name: w.titles[2] ?? '' })).toBeFocused();

    await page.reload();
    await expect(dialog.getByRole('heading', { level: 2, name: w.titles[2] ?? '' })).toBeFocused();
    await expect(dialog.getByText(w.progress(3))).toBeVisible();

    await page.keyboard.press('Escape');
    await expect(dialog.getByRole('button', { name: w.keep })).toBeFocused();
    await page.keyboard.press('Tab');
    await page.keyboard.press('Enter');
    await expect(dialog).toHaveCount(0);
    expect(await state(page)).toEqual({ done: true, step: 'team' });
  });
}

test('en at 360 px with reduced motion: one column, no sideways scroll, Suhail holds still', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await stubPreload(page, 'en');
  await page.setViewportSize({ width: 360, height: 800 });
  await page.goto('/');
  const dialog = page.getByRole('dialog', { name: WORDS.en.dialog });
  await expect(dialog).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  const motion = await page.locator('.onb-riser').evaluate((el) => getComputedStyle(el).animationName);
  expect(motion).toBe('none');
  await dialog.getByRole('button', { name: 'Start' }).click();
  await expect(dialog.getByText('Step 2 of 4')).toBeVisible();
  const transition = await page.locator('.onb-star').evaluate((el) => getComputedStyle(el).transitionDuration);
  expect(transition).toMatch(/^0s/);
});

for (const locale of ['ar', 'en'] as const) {
  test(`${locale} at 360 px: the last step's words and buttons keep equal inline margins`, async ({ page }) => {
    await stubPreload(page, locale, { done: false, step: 'message' });
    await page.setViewportSize({ width: 360, height: 800 });
    await page.goto('/');
    const dialog = page.getByRole('dialog', { name: WORDS[locale].dialog });
    await expect(dialog.getByRole('button', { name: WORDS[locale].finish })).toBeVisible();
    const margins = await page.evaluate(() => {
      const width = document.documentElement.clientWidth;
      return ['.onb-title', '.onb-starter', '.onb-nav'].map((sel) => {
        const r = document.querySelector(sel)?.getBoundingClientRect();
        return r ? [Math.round(r.left), Math.round(width - r.right)] : [-1, -2];
      });
    });
    for (const [start, end] of margins) {
      expect(start).toBeGreaterThanOrEqual(16);
      expect(Math.abs((start ?? 0) - (end ?? 0))).toBeLessThanOrEqual(1);
    }
  });
}

test('ar: Show the welcome again from the palette opens step 1 after it was done', async ({ page }) => {
  await stubPreload(page, 'ar', { done: true, step: 'message' });
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('/');
  await expect(page.getByRole('navigation').first()).toBeVisible();
  await page.keyboard.press('Control+k');
  await page.keyboard.type('الترحيب');
  await page.keyboard.press('Enter');
  const dialog = page.getByRole('dialog', { name: WORDS.ar.dialog });
  await expect(dialog.getByRole('heading', { level: 2, name: WORDS.ar.titles[0] ?? '' })).toBeFocused();
  expect(await state(page)).toEqual({ done: false, step: 'meet' });
});
