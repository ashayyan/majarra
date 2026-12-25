import { expect, test, type Page } from '@playwright/test';
import { expectNoAxeViolations } from './axe';
import { openSide } from './side';
import en from '../src/i18n/en.json' with { type: 'json' };

// P2-F2: the bot editor against the real renderer build, with the preload stubbed at the
// window.majarra boundary (as memory.spec.ts does). The stub keeps main's bot rules (P2-B1): at
// most 8 live bots (BOT_LIMIT), names unique ignoring case (BOT_NAME_TAKEN), unknown id NOT_FOUND,
// delete archives a bot with threads. Keyboard only where the brief says so.

const GENERAL_ID = '7b0c1d2e-3f40-4a51-8b62-7c8d9e0f1a01';
const START = [
  { id: GENERAL_ID, name: 'General', avatar: 'sky' },
  { id: '7b0c1d2e-3f40-4a51-8b62-7c8d9e0f1a02', name: 'Researcher', avatar: 'oasis' },
  { id: '7b0c1d2e-3f40-4a51-8b62-7c8d9e0f1a03', name: 'Computer operator', avatar: 'rose' },
];
const MORE = ['Writer', 'Translator', 'Tester', 'Accountant', 'Planner'].map((name, i) => ({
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

type Stub = { bots: { name: string; avatar: string; approvalLevel: string; rolePrompt: string }[]; calls: { channel: string; payload: unknown }[] };
const stub = (page: Page) => page.evaluate(() => (window as unknown as { botStub: Stub }).botStub);
const palette = async (page: Page, query: string) => {
  await page.keyboard.press('Control+KeyK');
  await page.getByRole('combobox', { name: 'Commands' }).fill(query);
  await page.keyboard.press('Enter');
};
const botsRegion = (page: Page, name: string) => page.getByRole('navigation').getByRole('region', { name });

test.beforeEach(async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
});

test('keyboard only: create, name taken, edit, delete', async ({ page }) => {
  await stubPreload(page);
  await page.goto('/');
  const region = botsRegion(page, 'Bots');
  await expect(region.getByLabel(en.botsCountLabel.replace('{count}', '3').replace('{max}', '8'))).toBeVisible();

  // Create from the palette.
  await palette(page, 'New bot');
  const dialog = page.getByRole('dialog', { name: en.botEditorNew });
  await expect(dialog).toBeVisible();
  const name = dialog.getByRole('textbox', { name: 'Name' });
  await expect(name).toBeFocused();
  // UX-14: the bot editor.
  await expectNoAxeViolations(page, 'bot editor');
  await page.keyboard.type('Translator');
  // Tab to the planet picker; ArrowRight is the next planet (gold → ember).
  await page.keyboard.press('Tab');
  await expect(dialog.getByRole('radio', { name: 'Gold' })).toBeFocused();
  await page.keyboard.press('ArrowRight');
  await expect(dialog.getByRole('radio', { name: 'Ember' })).toBeFocused();
  await expect(dialog.getByRole('radio', { name: 'Ember' })).toHaveAttribute('aria-checked', 'true');
  // Then the words it can be drafted from, the pack button and the role (Draft it waits for words).
  await page.keyboard.press('Tab');
  await expect(dialog.getByRole('textbox', { name: en.botDescribeLabel })).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(dialog.getByRole('button', { name: en.botPackImportOpen })).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(dialog.getByRole('textbox', { name: en.botRoleLabel })).toBeFocused();
  await page.keyboard.type('Translate with care.');
  await name.focus();
  await page.keyboard.press('Enter');
  await expect(dialog).toHaveCount(0);
  await expect(region.getByRole('button', { name: 'Translator, Idle: edit' })).toBeVisible();
  await expect(region.getByRole('status')).toHaveText(en.botCreated.replace('{name}', 'Translator'));
  await expect(region.getByText('4 of 8')).toBeVisible();
  expect((await stub(page)).bots.at(-1)).toMatchObject({ name: 'Translator', avatar: 'ember', rolePrompt: 'Translate with care.' });

  // The same name, in another case, is refused inline.
  await palette(page, 'New bot');
  await page.keyboard.type('general');
  await page.keyboard.press('Enter');
  const again = page.getByRole('dialog', { name: en.botEditorNew });
  await expect(again.getByText('You already have a bot called “general”. Pick another name.')).toBeVisible();
  await expect(again.getByRole('textbox', { name: 'Name' })).toBeFocused();
  await expect(again.getByRole('textbox', { name: 'Name' })).toHaveAttribute('aria-invalid', 'true');
  await page.keyboard.press('Escape');
  await expect(again).toHaveCount(0);

  // Edit from the palette: rename and pick Just do it, which warns.
  await palette(page, 'Edit Translator');
  const edit = page.getByRole('dialog', { name: 'Edit Translator' });
  await expect(edit).toBeVisible();
  await page.keyboard.press('Control+A');
  await page.keyboard.type('Live translator');
  await edit.getByRole('radio', { name: /Just do it/ }).focus();
  await page.keyboard.press('Space');
  await expect(edit.getByText(/won't wait for you/)).toBeVisible();
  await edit.getByRole('textbox', { name: 'Name' }).focus();
  await page.keyboard.press('Enter');
  await expect(edit).toHaveCount(0);
  await expect(region.getByRole('button', { name: 'Live translator, Idle: edit' })).toBeVisible();
  expect((await stub(page)).bots.at(-1)).toMatchObject({ name: 'Live translator', approvalLevel: 'just_do_it' });

  // Delete: from its row, the question first, "Keep it" focused.
  const row = region.getByRole('button', { name: 'Live translator, Idle: edit' });
  await row.focus();
  await page.keyboard.press('Enter');
  const del = page.getByRole('dialog', { name: 'Edit Live translator' });
  await del.getByRole('button', { name: 'Delete bot' }).focus();
  await page.keyboard.press('Enter');
  const question = del.getByRole('group', { name: 'Delete Live translator?' });
  await expect(question).toContainText('If it has chats, they stay in your list');
  await expect(question).toContainText("It leaves every room it's in");
  await expect(question.getByRole('button', { name: 'Keep it' })).toBeFocused();
  await page.keyboard.press('Tab');
  await page.keyboard.press('Enter');
  await expect(del).toHaveCount(0);
  await expect(region.getByRole('button', { name: 'Live translator, Idle: edit' })).toHaveCount(0);
  await expect(region.getByRole('status')).toHaveText(en.botRemoved.replace('{name}', 'Live translator'));
  await expect(region.getByRole('button', { name: 'New bot' })).toBeFocused();
});

test('New chat with a bot creates its thread with the bot id', async ({ page }) => {
  await stubPreload(page);
  await page.goto('/');
  await expect(botsRegion(page, 'Bots').getByText('3 of 8')).toBeVisible();
  const region = botsRegion(page, 'Bots');
  // A row's own buttons take the pointer once it is over the row.
  await region.getByRole('listitem').filter({ hasText: 'General' }).hover();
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
  const region = botsRegion(page, 'Bots');
  await expect(region.getByText('8 of 8')).toBeVisible();
  const add = region.getByRole('button', { name: 'New bot' });
  await expect(add).toHaveAttribute('aria-disabled', 'true');
  await expect(region.getByText(en.botsFull)).toBeVisible();
  // Reachable, but does nothing (Playwright, like assistive tech, treats it as disabled).
  await add.focus();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('dialog')).toHaveCount(0);

  await palette(page, 'new bot');
  const dialog = page.getByRole('dialog', { name: en.botEditorNew });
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
  await botsRegion(page, 'Bots').getByRole('button', { name: 'New bot' }).click();
  const dialog = page.getByRole('dialog', { name: en.botEditorNew });
  await expect(dialog).toHaveAttribute('data-motion', 'still');
  expect(await dialog.evaluate((el) => getComputedStyle(el).animationName)).toBe('none');
  expect(await dialog.locator('.bot-hero-planet').evaluate((el) => getComputedStyle(el).animationName)).toBe('none');
});

test('360px: the sheet takes the window, no sideways scroll, Tab stays inside it', async ({ page }) => {
  await stubPreload(page);
  await page.setViewportSize({ width: 360, height: 800 });
  await page.goto('/');
  await openSide(page);
  await botsRegion(page, 'Bots').getByRole('button', { name: 'New bot' }).click();
  const dialog = page.getByRole('dialog', { name: en.botEditorNew });
  // The sheet slides in, so its box is measured by layout; then it rests against the edge.
  expect(await dialog.evaluate((el) => (el as HTMLElement).offsetWidth)).toBe(360);
  await expect.poll(async () => (await dialog.boundingBox())?.x).toBe(0);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(360);
  for (let i = 0; i < 30; i++) {
    await page.keyboard.press('Tab');
    expect(await dialog.evaluate((el) => el.contains(document.activeElement))).toBe(true);
  }
});

// The page: what it does, runs on, when to ask, then one "More options" fold; nothing chosen inside
// it is lost when it closes and opens again, and the bot is created with it. A cap in dollars shows
// only once the bot runs on a key.
test('the editor: three parts, More options folded, a cap only on a key', async ({ page }) => {
  await stubPreload(page);
  await page.goto('/');
  await botsRegion(page, 'Bots').getByRole('button', { name: 'New bot' }).click();
  const dialog = page.getByRole('dialog', { name: en.botEditorNew });
  await expect(dialog.getByRole('heading', { level: 3 })).toHaveText([en.botGroupStart, en.botGroupWhat, en.botGroupRuns, en.botApprovalLabel]);
  const brief = dialog.getByRole('radio', { name: en.toneBrief });
  await expect(brief).toBeHidden();
  const more = dialog.getByText(en.botMoreOptions, { exact: true });
  await more.click();
  await brief.check();
  await more.click();
  await expect(brief).toBeHidden();
  await more.click();
  await expect(brief).toBeChecked();

  const cap = dialog.getByRole('radio', { name: en.botBudgetCap });
  await expect(cap).toHaveCount(0);
  await expect(dialog.getByText(en.botPlanCovers)).toBeVisible();
  // Not signed in, so it waits under More engines; once picked, the fold says so.
  const engines = dialog.getByText(en.botEngineMore, { exact: true });
  await expect(dialog.getByRole('radio', { name: 'OpenAI API' })).toBeHidden();
  await engines.click();
  await dialog.getByRole('radio', { name: 'OpenAI API' }).check();
  await engines.click();
  await expect(dialog.getByText(en.botEngineMorePicked.replace('{engine}', 'OpenAI API'))).toBeVisible();
  await expect(dialog.getByText(en.botPlanCovers)).toHaveCount(0);
  await cap.check();
  await dialog.getByRole('textbox', { name: en.botBudgetAmount }).fill('2');
  await dialog.getByRole('textbox', { name: 'Name' }).fill('Budgeted');
  await dialog.getByRole('button', { name: 'Create bot' }).click();
  await expect(dialog).toHaveCount(0);
  expect((await stub(page)).bots.at(-1)).toMatchObject({ name: 'Budgeted', engine: 'openai', budgetDaily: 2, tone: 'brief' });
});
