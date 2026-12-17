import { expect, test, type Page } from '@playwright/test';
import { expectNoAxeViolations } from './axe';

// P2-F2: the bot editor against the real renderer build, with the preload stubbed at the
// window.majarra boundary (as memory.spec.ts does). The stub keeps main's bot rules (P2-B1): at
// most 8 live bots (BOT_LIMIT), names unique ignoring case (BOT_NAME_TAKEN), unknown id NOT_FOUND,
// delete archives a bot with threads. Keyboard only where the brief says so, both languages.

const GENERAL_ID = '7b0c1d2e-3f40-4a51-8b62-7c8d9e0f1a01';
const START = [
  { id: GENERAL_ID, name: 'General', avatar: 'sky' },
  { id: '7b0c1d2e-3f40-4a51-8b62-7c8d9e0f1a02', name: 'الباحث', avatar: 'oasis' },
  { id: '7b0c1d2e-3f40-4a51-8b62-7c8d9e0f1a03', name: 'Computer operator', avatar: 'rose' },
];
const MORE = ['Writer', 'المترجم', 'Tester', 'المحاسب', 'Planner'].map((name, i) => ({
  id: `7b0c1d2e-3f40-4a51-8b62-7c8d9e0f1b0${String(i)}`,
  name,
  avatar: ['gold', 'ember', 'sky', 'oasis', 'rose'][i] ?? 'sky',
}));

async function stubPreload(page: Page, bots = START): Promise<void> {
  await page.addInitScript(
    ({ seed }) => {
      const at = '2026-12-10T08:00:00.000Z';
      const full = (b: { id: string; name: string; avatar: string }) => ({
        ...b,
        rolePrompt: '',
        description: '',
        engine: 'claude',
        model: null as string | null,
        approvalLevel: 'ask_risky',
        budgetDaily: null as number | null,
        tone: null as string | null,
        createdAt: at,
        updatedAt: at,
      });
      const bots = seed.map(full);
      const threads: { id: string; title: string; createdAt: string; updatedAt: string; botId?: string }[] = [];
      const calls: { channel: string; payload: Record<string, unknown> }[] = [];
      const fail = (code: string) => ({ ok: false, error: { code, message: 'Request failed' } });
      const key = (n: string) => n.trim().normalize('NFC').toLowerCase();
      const taken = (name: string, except: string | null) => bots.some((b) => b.id !== except && key(b.name) === key(name));
      const api = {
        channels: ['engine.detect', 'thread.list', 'thread.create', 'thread.send', 'bot.list', 'bot.create', 'bot.update', 'bot.delete'],
        invoke: async (channel: string, payload: Record<string, unknown>) => {
          calls.push({ channel, payload });
          switch (channel) {
            case 'engine.detect':
              return { ok: true, data: { state: 'ready', version: '2.1.0' } };
            case 'thread.list':
              return { ok: true, data: threads };
            case 'thread.create': {
              if (payload.botId !== undefined && !bots.some((b) => b.id === payload.botId)) return fail('NOT_FOUND');
              const thread = {
                id: crypto.randomUUID(),
                title: String(payload.title),
                createdAt: at,
                updatedAt: at,
                ...(typeof payload.botId === 'string' ? { botId: payload.botId } : {}),
              };
              threads.push(thread);
              return { ok: true, data: thread };
            }
            case 'bot.list':
              return { ok: true, data: { bots } };
            case 'bot.create': {
              if (bots.length >= 8) return fail('BOT_LIMIT');
              const name = String(payload.name).trim();
              if (taken(name, null)) return fail('BOT_NAME_TAKEN');
              const bot = { ...full({ id: crypto.randomUUID(), name, avatar: String(payload.avatar) }), ...payload, name };
              bots.push(bot as (typeof bots)[number]);
              return { ok: true, data: bot };
            }
            case 'bot.update': {
              const bot = bots.find((b) => b.id === payload.botId);
              if (!bot) return fail('NOT_FOUND');
              if (typeof payload.name === 'string' && taken(payload.name, bot.id)) return fail('BOT_NAME_TAKEN');
              Object.assign(bot, payload);
              delete (bot as Record<string, unknown>).botId;
              return { ok: true, data: bot };
            }
            case 'bot.delete': {
              const at = bots.findIndex((b) => b.id === payload.botId);
              if (at < 0) return fail('NOT_FOUND');
              const [gone] = bots.splice(at, 1);
              return { ok: true, data: { deleted: true, archived: threads.some((t) => t.botId === gone?.id) } };
            }
            default:
              return fail('NOT_IMPLEMENTED');
          }
        },
        onRunEvent: () => () => {},
      };
      Object.assign(window, { majarra: Object.freeze(api), botStub: { bots, calls } });
    },
    { seed: bots },
  );
}

type Stub = { bots: { name: string; avatar: string; approvalLevel: string }[]; calls: { channel: string; payload: unknown }[] };
const stub = (page: Page) => page.evaluate(() => (window as unknown as { botStub: Stub }).botStub);
const palette = async (page: Page, query: string) => {
  await page.keyboard.press('Control+KeyK');
  await page.getByRole('combobox', { name: /^(الأوامر|Commands)$/ }).fill(query);
  await page.keyboard.press('Enter');
};
const botsRegion = (page: Page, name: string) => page.getByRole('navigation').getByRole('region', { name });

test.beforeEach(async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
});

test('Arabic, keyboard only: create, name taken, edit, delete', async ({ page }) => {
  await stubPreload(page);
  await page.goto('/');
  const region = botsRegion(page, 'البوتات');
  await expect(region.getByLabel('3 من 8 كواكب في سمائك')).toBeVisible();

  // Create from the palette.
  await palette(page, 'بوت جديد');
  const dialog = page.getByRole('dialog', { name: 'سمِّ كوكبًا جديدًا' });
  await expect(dialog).toBeVisible();
  const name = dialog.getByRole('textbox', { name: 'الاسم' });
  await expect(name).toBeFocused();
  // UX-14: the bot editor.
  await expectNoAxeViolations(page, 'bot editor');
  await page.keyboard.type('المترجم');
  // Tab to the planet picker; in RTL ArrowLeft is the next planet (gold → ember).
  await page.keyboard.press('Tab');
  await expect(dialog.getByRole('radio', { name: 'ذهبي' })).toBeFocused();
  await page.keyboard.press('ArrowLeft');
  await expect(dialog.getByRole('radio', { name: 'جمري' })).toBeFocused();
  await expect(dialog.getByRole('radio', { name: 'جمري' })).toHaveAttribute('aria-checked', 'true');
  await page.keyboard.press('Tab');
  await page.keyboard.type('ترجم بين العربية والإنجليزية بدقة.');
  await page.keyboard.press('Shift+Tab');
  await page.keyboard.press('Shift+Tab');
  await page.keyboard.press('Enter');
  await expect(dialog).toHaveCount(0);
  await expect(region.getByRole('button', { name: /^المترجم، / })).toBeVisible();
  await expect(region.getByRole('status')).toHaveText('أضفنا «المترجم» كوكبًا جديدًا في سمائك.');
  await expect(region.getByText('4 من 8')).toBeVisible();
  expect((await stub(page)).bots.at(-1)).toMatchObject({ name: 'المترجم', avatar: 'ember' });

  // The same name, in another case, is refused inline.
  await palette(page, 'بوت جديد');
  await page.keyboard.type('general');
  await page.keyboard.press('Enter');
  const again = page.getByRole('dialog', { name: 'سمِّ كوكبًا جديدًا' });
  await expect(again.getByText('لديك بوت اسمه «general». اختر اسمًا آخر.')).toBeVisible();
  await expect(again.getByRole('textbox', { name: 'الاسم' })).toBeFocused();
  await expect(again.getByRole('textbox', { name: 'الاسم' })).toHaveAttribute('aria-invalid', 'true');
  await page.keyboard.press('Escape');
  await expect(again).toHaveCount(0);

  // Edit from the palette: rename and pick Just do it, which warns.
  await palette(page, 'عدّل المترجم');
  const edit = page.getByRole('dialog', { name: 'تعديل المترجم' });
  await expect(edit).toBeVisible();
  await page.keyboard.press('Control+A');
  await page.keyboard.type('المترجم الفوري');
  await edit.getByRole('radio', { name: /نفّذ مباشرة/ }).focus();
  await page.keyboard.press('Space');
  await expect(edit.getByText(/لن ينتظرك/)).toBeVisible();
  await edit.getByRole('textbox', { name: 'الاسم' }).focus();
  await page.keyboard.press('Enter');
  await expect(edit).toHaveCount(0);
  await expect(region.getByRole('button', { name: /^المترجم الفوري، / })).toBeVisible();
  expect((await stub(page)).bots.at(-1)).toMatchObject({ name: 'المترجم الفوري', approvalLevel: 'just_do_it' });

  // Delete: from its row, the question first, "Keep it" focused.
  const row = region.getByRole('button', { name: /^المترجم الفوري، / });
  await row.focus();
  await page.keyboard.press('Enter');
  const del = page.getByRole('dialog', { name: 'تعديل المترجم الفوري' });
  await del.getByRole('button', { name: 'احذف البوت' }).focus();
  await page.keyboard.press('Enter');
  const question = del.getByRole('group', { name: 'حذف «المترجم الفوري»؟' });
  await expect(question).toContainText('إن كانت له محادثات فستبقى في قائمتك');
  await expect(question).toContainText('ويخرج من كل غرفة هو فيها');
  await expect(question.getByRole('button', { name: 'أبقِه' })).toBeFocused();
  await page.keyboard.press('Tab');
  await page.keyboard.press('Enter');
  await expect(del).toHaveCount(0);
  await expect(region.getByRole('button', { name: /^المترجم الفوري، / })).toHaveCount(0);
  await expect(region.getByRole('status')).toHaveText('حذفنا «المترجم الفوري» من سمائك.');
  await expect(region.getByRole('button', { name: 'بوت جديد' })).toBeFocused();
});

test('English: New chat with a bot creates its thread with the bot id', async ({ page }) => {
  await stubPreload(page);
  await page.goto('/');
  await expect(botsRegion(page, 'البوتات').getByText('3 من 8')).toBeVisible();
  await palette(page, 'English');
  const region = botsRegion(page, 'Bots');
  await region.getByRole('button', { name: 'New chat with General' }).click();
  const main = page.getByRole('main');
  await expect(main.getByRole('heading', { level: 2 })).toHaveText('New chat with General');
  const box = main.getByRole('textbox', { name: 'Your message' });
  await expect(box).toBeFocused();
  await page.keyboard.type('Plan my week');
  await page.keyboard.press('Enter');
  await expect
    .poll(async () => (await stub(page)).calls.find((c) => c.channel === 'thread.create')?.payload)
    .toEqual({ title: 'Plan my week', botId: GENERAL_ID });
});

test('limit: at 8 bots New bot is disabled and the editor explains, in Suhail’s voice', async ({ page }) => {
  await stubPreload(page, [...START, ...MORE]);
  await page.goto('/');
  await expect(botsRegion(page, 'البوتات').getByText('8 من 8')).toBeVisible();
  await palette(page, 'English');
  const region = botsRegion(page, 'Bots');
  await expect(region.getByText('8 of 8')).toBeVisible();
  const add = region.getByRole('button', { name: 'New bot' });
  await expect(add).toHaveAttribute('aria-disabled', 'true');
  await expect(region.getByText('Your sky holds 8 planets, the most it can.', { exact: false })).toBeVisible();
  // Reachable, but does nothing (Playwright, like assistive tech, treats it as disabled).
  await add.focus();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('dialog')).toHaveCount(0);

  await palette(page, 'new bot');
  const dialog = page.getByRole('dialog', { name: 'Name a new planet' });
  await expect(dialog.getByRole('alert')).toContainText('Delete a bot to make room for another.');
  await page.keyboard.type('Ninth');
  await page.keyboard.press('Enter');
  await expect(dialog.getByRole('button', { name: 'Create bot' })).toHaveAttribute('aria-disabled', 'true');
  expect((await stub(page)).calls.filter((c) => c.channel === 'bot.create')).toHaveLength(0);
});

test('reduced motion: the sheet and the new planet hold still', async ({ page }) => {
  await stubPreload(page);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/');
  await botsRegion(page, 'البوتات').getByRole('button', { name: 'بوت جديد' }).click();
  const dialog = page.getByRole('dialog', { name: 'سمِّ كوكبًا جديدًا' });
  await expect(dialog).toHaveAttribute('data-motion', 'still');
  expect(await dialog.evaluate((el) => getComputedStyle(el).animationName)).toBe('none');
  expect(await dialog.locator('.bot-hero-planet').evaluate((el) => getComputedStyle(el).animationName)).toBe('none');
});

test('360px: the sheet takes the window, no sideways scroll, Tab stays inside it', async ({ page }) => {
  await stubPreload(page);
  await page.setViewportSize({ width: 360, height: 800 });
  await page.goto('/');
  await botsRegion(page, 'البوتات').getByRole('button', { name: 'بوت جديد' }).click();
  const dialog = page.getByRole('dialog', { name: 'سمِّ كوكبًا جديدًا' });
  const box = await dialog.boundingBox();
  expect(box?.width).toBe(360);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(360);
  for (let i = 0; i < 30; i++) {
    await page.keyboard.press('Tab');
    expect(await dialog.evaluate((el) => el.contains(document.activeElement))).toBe(true);
  }
});

// UX-13 (DESIGN.md §5): three groups, then one "More options" fold; nothing chosen inside it is
// lost when it closes and opens again, and the bot is created with it.
test('the editor: three groups, More options folded, a choice survives fold and unfold', async ({ page }) => {
  await stubPreload(page);
  await page.goto('/');
  await botsRegion(page, 'البوتات').getByRole('button', { name: 'بوت جديد' }).click();
  const dialog = page.getByRole('dialog', { name: 'سمِّ كوكبًا جديدًا' });
  await expect(dialog.getByRole('heading', { level: 3 })).toHaveText(['الاسم والكوكب', 'ما يفعله', 'يعمل على']);
  const tone = dialog.getByRole('radio', { name: 'خليجي' });
  await expect(tone).toBeHidden();
  const more = dialog.getByText('خيارات أكثر: الميزانية والبدائل والأسلوب');
  await more.click();
  await tone.check();
  await more.click();
  await expect(tone).toBeHidden();
  await more.click();
  await expect(tone).toBeChecked();
  await dialog.getByRole('textbox', { name: 'الاسم' }).fill('الخليجي');
  await dialog.getByRole('button', { name: 'أنشئ البوت' }).click();
  await expect(dialog).toHaveCount(0);
  expect((await stub(page)).bots.at(-1)).toMatchObject({ name: 'الخليجي', tone: 'khaleeji' });
});
