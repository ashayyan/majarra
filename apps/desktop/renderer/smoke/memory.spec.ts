import { expect, test, type Page } from '@playwright/test';
import { expectNoAxeViolations } from './axe';
import { openMore, side } from './side';

// P2-F3: the memory panel against the real renderer build, with the preload stubbed at the
// window.majarra boundary (as palette.spec.ts does). The stub keeps main's memory rules (P2-B3):
// newest first, an edit supersedes (old kept, hidden unless includeSuperseded), forget deletes the
// fact and every earlier version, an unknown fact is NOT_FOUND. Keyboard only.

const RESEARCHER_ID = '7b0c1d2e-3f40-4a51-8b62-7c8d9e0f1a02';
const BOTS = [
  { id: '7b0c1d2e-3f40-4a51-8b62-7c8d9e0f1a01', name: 'General', avatar: 'sky' },
  { id: RESEARCHER_ID, name: 'Researcher', avatar: 'oasis' },
];
const FACTS = [
  { id: '7a2d4c1e-0b3f-4e5a-8c6d-1e2f3a4b5c01', scope: 'user', botId: null, text: 'Prefers short replies in plain English' },
  { id: '7a2d4c1e-0b3f-4e5a-8c6d-1e2f3a4b5c02', scope: 'user', botId: null, text: 'Works in Riyadh time (UTC+3)' },
  { id: '7a2d4c1e-0b3f-4e5a-8c6d-1e2f3a4b5c03', scope: 'bot', botId: RESEARCHER_ID, text: 'Cite sources with links' },
];

async function stubPreload(page: Page): Promise<void> {
  await page.addInitScript(
    ({ bots, facts }) => {
      const at = '2026-12-10T08:00:00.000Z';
      const memory = facts.map((f) => ({ ...f, source: 'user', runId: null, createdAt: at, supersededBy: null as string | null, pinned: true, outside: false }));
      const fullBots = bots.map((b) => ({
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
      const calls: { channel: string; payload: unknown }[] = [];
      const notFound = { ok: false, error: { code: 'NOT_FOUND', message: 'Not found' } };
      const add = (scope: string, botId: string | null, text: string) => {
        const fact = {
          id: crypto.randomUUID(),
          scope,
          botId,
          text: text.trim(),
          source: 'user',
          runId: null,
          createdAt: new Date().toISOString(),
          supersededBy: null as string | null,
          pinned: true,
          outside: false,
        };
        memory.unshift(fact);
        return fact;
      };
      const api = {
        channels: ['engine.detect', 'thread.list', 'bot.list', 'memory.list', 'memory.add', 'memory.update', 'memory.forget'],
        invoke: async (channel: string, payload: Record<string, unknown>) => {
          calls.push({ channel, payload });
          switch (channel) {
            case 'engine.detect':
              return { ok: true, data: { state: 'ready', version: '2.1.0' } };
            case 'thread.list':
              return { ok: true, data: [] };
            case 'bot.list':
              return { ok: true, data: { bots: fullBots } };
            case 'memory.list': {
              const botId = payload.scope === 'bot' ? payload.botId : null;
              const list = memory.filter(
                (f) => f.scope === payload.scope && f.botId === botId && (payload.includeSuperseded === true || !f.supersededBy),
              );
              // P8-B1: how full the always-read memory is, as main answers.
              const used = list.filter((f) => f.pinned && !f.supersededBy).reduce((n, f) => n + f.text.length, 0);
              return { ok: true, data: { facts: list, pinned: { used, max: payload.scope === 'user' ? 1500 : 2500 } } };
            }
            case 'memory.add':
              return {
                ok: true,
                data: { fact: add(String(payload.scope), (payload.botId as string | undefined) ?? null, String(payload.text)) },
              };
            case 'memory.update': {
              const old = memory.find((f) => f.id === payload.id && !f.supersededBy);
              if (!old) return notFound;
              const fact = add(old.scope, old.botId, String(payload.text));
              old.supersededBy = fact.id;
              return { ok: true, data: { fact } };
            }
            case 'memory.forget': {
              const doomed = new Set([String(payload.id)]);
              for (let grew = true; grew; ) {
                grew = false;
                for (const f of memory) {
                  if (f.supersededBy && doomed.has(f.supersededBy) && !doomed.has(f.id)) {
                    doomed.add(f.id);
                    grew = true;
                  }
                }
              }
              const before = memory.length;
              memory.splice(0, memory.length, ...memory.filter((f) => !doomed.has(f.id)));
              return { ok: true, data: { forgotten: memory.length < before } };
            }
            default:
              return { ok: false, error: { code: 'NOT_IMPLEMENTED', message: 'stub' } };
          }
        },
        onRunEvent: () => () => {},
      };
      Object.assign(window, { majarra: Object.freeze(api), memoryStub: { memory, calls } });
    },
    { bots: BOTS, facts: FACTS },
  );
}

/** Facts the stub holds now, earlier versions included. */
const stored = (page: Page) =>
  page.evaluate(() => (window as unknown as { memoryStub: { memory: { text: string; supersededBy: string | null }[] } }).memoryStub.memory);

const sheet = (page: Page, name: string) => page.getByRole('dialog', { name });
/** The top-level facts (earlier versions nest their own list). */
const facts = (page: Page, list: string) => page.getByRole('list', { name: list }).locator(':scope > li');

test.beforeEach(async ({ page }) => {
  await stubPreload(page);
  await page.setViewportSize({ width: 1280, height: 800 });
});

test('keyboard only: open from More, add, edit, see the earlier version, forget, Esc back to More', async ({
  page,
}) => {
  await page.goto('/');
  const more = side(page).getByRole('button', { name: 'More', exact: true });
  await expect(more).toBeVisible();
  await more.focus();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('menuitem').first()).toBeFocused();
  const memory = page.getByRole('menuitem', { name: 'Memory' });
  while (!(await memory.evaluate((el) => el === document.activeElement))) await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');

  const dialog = sheet(page, 'What Majarra remembers');
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole('tab', { name: 'You' })).toBeFocused();
  await expect(facts(page, 'Remembered')).toHaveCount(2);
  await expect(facts(page, 'Remembered').first().locator('.fact-text')).toHaveAttribute('dir', 'auto');
  // UX-14: the memory panel.
  await expectNoAxeViolations(page, 'memory panel');

  // Add: Tab past the Remembered tab to the box, type, Enter.
  await page.keyboard.press('Tab');
  await expect(dialog.getByRole('tab', { name: 'Remembered' })).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(dialog.getByRole('textbox', { name: 'Something to remember' })).toBeFocused();
  await page.keyboard.type('Drinks coffee without sugar');
  await page.keyboard.press('Enter');
  await expect(facts(page, 'Remembered')).toHaveCount(3);
  await expect(facts(page, 'Remembered').first()).toContainText('Drinks coffee without sugar');
  await expect(dialog.getByRole('status')).toHaveText('Remembered.');

  // Edit the new fact: its Edit button, new wording, Enter.
  const first = facts(page, 'Remembered').first();
  await first.getByRole('button', { name: 'Edit' }).focus();
  await page.keyboard.press('Enter');
  const box = dialog.getByRole('textbox', { name: 'Edit this memory' });
  await expect(box).toBeFocused();
  await box.fill('Drinks coffee with a little sugar');
  await page.keyboard.press('Enter');
  await expect(facts(page, 'Remembered').first()).toContainText('Drinks coffee with a little sugar');
  await expect(dialog.getByText('Drinks coffee without sugar')).toHaveCount(0);
  await expect(facts(page, 'Remembered').first().getByRole('button', { name: 'Edit' })).toBeFocused();

  // Earlier versions: the old wording is kept until forgotten.
  await dialog.getByRole('checkbox', { name: 'Show earlier versions' }).check();
  await expect(facts(page, 'Remembered').first().getByRole('list', { name: 'Earlier versions' })).toContainText(
    'Drinks coffee without sugar',
  );

  // Forget, from the fact's menu: the question says every earlier version goes and there is no undo;
  // Keep it has focus.
  await facts(page, 'Remembered').first().getByRole('button', { name: /^More for / }).focus();
  await page.keyboard.press('Enter');
  await expect(dialog.getByRole('menuitem', { name: 'Stop always reading' })).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await expect(dialog.getByRole('menuitem', { name: 'Forget' })).toBeFocused();
  await page.keyboard.press('Enter');
  const question = dialog.getByRole('group', { name: 'Forget this for good?' });
  await expect(question).toContainText("I'll delete it and every earlier version of it. There's no undo.");
  await expect(question.getByRole('button', { name: 'Keep it' })).toBeFocused();
  await page.keyboard.press('Tab');
  await page.keyboard.press('Enter');
  await expect(facts(page, 'Remembered')).toHaveCount(2);
  await expect(dialog.getByRole('status')).toHaveText('Forgotten, with every earlier version.');
  const left = await stored(page);
  expect(left.map((f) => f.text)).not.toContain('Drinks coffee without sugar');
  expect(left.map((f) => f.text)).not.toContain('Drinks coffee with a little sugar');

  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await expect(more).toBeFocused();
});

test('Ctrl+K opens memory, arrows pick a bot by its planet, add to that bot only', async ({ page }) => {
  await page.goto('/');
  await side(page).getByRole('button', { name: 'More', exact: true }).waitFor();
  await page.keyboard.press('Control+KeyK');
  await page.getByRole('combobox', { name: 'Commands' }).fill('memory');
  await page.keyboard.press('Enter');

  const dialog = sheet(page, 'What Majarra remembers');
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole('tab', { name: 'You' })).toBeFocused();
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('ArrowRight');
  const researcher = dialog.getByRole('tab', { name: 'Researcher' });
  await expect(researcher).toBeFocused();
  await expect(researcher.locator('.planet[data-color="oasis"]')).toHaveCount(1);
  await expect(facts(page, 'Remembered')).toHaveText([/Cite sources with links/]);

  await page.keyboard.press('Tab');
  await expect(dialog.getByRole('tab', { name: 'Remembered' })).toBeFocused();
  await page.keyboard.press('Tab');
  await page.keyboard.type('Prefers peer-reviewed papers');
  await page.keyboard.press('Enter');
  await expect(facts(page, 'Remembered').first()).toContainText('Prefers peer-reviewed papers');
  const calls = await page.evaluate(
    () => (window as unknown as { memoryStub: { calls: { channel: string; payload: unknown }[] } }).memoryStub.calls,
  );
  expect(calls.find((c) => c.channel === 'memory.add')?.payload).toEqual({
    scope: 'bot',
    botId: RESEARCHER_ID,
    text: 'Prefers peer-reviewed papers',
  });

  // Back on You, the bot's fact is not there.
  await researcher.focus();
  await page.keyboard.press('Home');
  await expect(facts(page, 'Remembered')).toHaveCount(2);
  await expect(dialog.getByText('Prefers peer-reviewed papers')).toHaveCount(0);
});

test('reduced motion: the sheet opens without animation', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/');
  await openMore(page, 'Memory');
  const dialog = sheet(page, 'What Majarra remembers');
  await expect(dialog).toHaveAttribute('data-motion', 'still');
  expect(await dialog.evaluate((el) => getComputedStyle(el).animationName)).toBe('none');
});

test('360px: the sheet takes the window, no sideways scroll, Tab stays inside it', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 800 });
  await page.goto('/');
  await openMore(page, 'Memory');
  const dialog = sheet(page, 'What Majarra remembers');
  await expect(facts(page, 'Remembered')).toHaveCount(2);
  // The sheet slides in, so its box is measured by layout; then it rests against the edge.
  expect(await dialog.evaluate((el) => (el as HTMLElement).offsetWidth)).toBe(360);
  await expect.poll(async () => (await dialog.boundingBox())?.x).toBe(0);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(360);
  for (let i = 0; i < 20; i++) {
    await page.keyboard.press('Tab');
    expect(await dialog.evaluate((el) => el.contains(document.activeElement))).toBe(true);
  }
});

// UX-11 (DESIGN F14): one visible action per fact. Always read and Forget are in the row's menu,
// one Tab after Edit, and the whole menu fits in the sheet.
test('a fact row: Edit shows, and its menu is reached by Tab and stays on screen', async ({ page }) => {
  await page.goto('/');
  await openMore(page, 'Memory');
  const dialog = sheet(page, 'What Majarra remembers');
  const last = facts(page, 'Remembered').last();
  await expect(last.getByRole('button', { name: 'Edit' })).toBeVisible();
  await last.getByRole('button', { name: 'Edit' }).focus();
  await page.keyboard.press('Tab');
  await expect(last.getByRole('button', { name: /^More for / })).toBeFocused();
  await page.keyboard.press('ArrowDown');
  const menu = dialog.getByRole('menu');
  await expect(menu).toBeInViewport({ ratio: 1 });
  await expect(menu.getByRole('menuitem')).toHaveText(['Stop always reading', 'Forget']);
  await expectNoAxeViolations(page, 'memory panel with a menu');
  await page.keyboard.press('Escape');
  await expect(dialog).toBeVisible();
});
