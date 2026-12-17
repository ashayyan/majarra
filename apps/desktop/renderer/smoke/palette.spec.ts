import { expect, test, type Page } from '@playwright/test';
import { expectNoAxeViolations } from './axe';

// UX-5: Ctrl+K palette and Ctrl+digit jumps against the real renderer build, with the preload
// stubbed at the window.majarra boundary (as engine.spec.ts does): three threads, newest first.

const THREADS = [
  {
    id: '3f1c2a8e-6b1d-4c1e-9f3a-1a2b3c4d5e01',
    title: 'خطة إطلاق النسخة الأولى',
    updatedAt: '2026-12-10T05:40:00.000Z',
  },
  {
    id: '3f1c2a8e-6b1d-4c1e-9f3a-1a2b3c4d5e02',
    title: 'Fix CI on Windows runner',
    updatedAt: '2026-12-09T18:05:00.000Z',
  },
  { id: '3f1c2a8e-6b1d-4c1e-9f3a-1a2b3c4d5e03', title: 'مراجعة تصميم Suhail', updatedAt: '2026-12-10T06:10:00.000Z' },
];

async function stubPreload(page: Page): Promise<void> {
  await page.addInitScript((threads) => {
    const full = threads.map((t) => ({ ...t, createdAt: t.updatedAt }));
    const api = {
      channels: [
        'app.ping',
        'engine.detect',
        'thread.list',
        'thread.create',
        'thread.get',
        'thread.send',
        'approval.decide',
      ],
      invoke: async (channel: string, payload: { threadId?: string }) => {
        if (channel === 'engine.detect') return { ok: true, data: { state: 'ready', version: '2.1.0' } };
        if (channel === 'thread.list') return { ok: true, data: full };
        if (channel === 'thread.get') {
          const t = full.find((x) => x.id === payload.threadId);
          return { ok: true, data: t ? { id: t.id, title: t.title, messages: [] } : null };
        }
        return { ok: false, error: { code: 'NOT_IMPLEMENTED', message: 'stub' } };
      },
      onRunEvent: () => () => {},
    };
    Object.assign(window, { majarra: Object.freeze(api) });
  }, THREADS);
}

const chatTitle = (page: Page) => page.locator('main .chat-title');

test.beforeEach(async ({ page }) => {
  await stubPreload(page);
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('/');
  // The rail lists the threads once thread.list answers.
  await expect(page.getByRole('button', { name: /مراجعة تصميم Suhail/ })).toBeVisible();
});

test('Ctrl+K, type, Enter jumps to the thread and gives the composer focus', async ({ page }) => {
  await page.keyboard.press('Control+KeyK');
  const dialog = page.getByRole('dialog', { name: 'الأوامر' });
  await expect(dialog).toBeVisible();
  const combo = page.getByRole('combobox', { name: /^(الأوامر|Commands)$/ });
  await expect(combo).toBeFocused();
  // UX-14: the palette, open over the app.
  await expectNoAxeViolations(page, 'palette');
  await combo.fill('windows');
  await expect(page.getByRole('listbox').getByRole('option')).toHaveCount(1);
  await page.keyboard.press('Enter');
  await expect(dialog).toHaveCount(0);
  await expect(chatTitle(page)).toHaveText('Fix CI on Windows runner');
  await expect(page.getByRole('textbox', { name: 'رسالتك' })).toBeFocused();
});

test('arrows walk the options and Esc gives focus back to the rail search', async ({ page }) => {
  // UX-9: on a wide window the rail's search opens the palette; the title bar's Commands button is for narrower ones.
  const button = page.getByRole('button', { name: 'ابحث أو نفّذ أمرًا' });
  await button.click();
  const combo = page.getByRole('combobox', { name: /^(الأوامر|Commands)$/ });
  const active = () =>
    combo.evaluate((el) => document.getElementById(el.getAttribute('aria-activedescendant') ?? '')?.textContent);
  const first = await active();
  await page.keyboard.press('ArrowDown');
  expect(await active()).not.toBe(first);
  // The gold marker: the 4px focus ring belongs to the field, the active option wears gold.
  expect(await combo.evaluate((el) => getComputedStyle(el).outlineWidth)).toBe('2px');
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(button).toBeFocused();
});

test('Ctrl+3 on the Arabic layout jumps to the third thread in the rail', async ({ page }) => {
  // Playwright sends the physical key; the keymap reads event.code, not the typed character.
  await page.keyboard.press('Control+Digit3');
  await expect(chatTitle(page)).toHaveText('Fix CI on Windows runner');
  await page.keyboard.press('Control+Digit1');
  await expect(chatTitle(page)).toHaveText('مراجعة تصميم Suhail');
});

test('the palette fits a 360px window with no sideways scroll', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 740 });
  await page.keyboard.press('Control+KeyK');
  const panel = await page.locator('.palette-panel').boundingBox();
  expect(panel && panel.x >= 0 && panel.x + panel.width <= 360).toBe(true);
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth),
  ).toBeLessThanOrEqual(0);
});
