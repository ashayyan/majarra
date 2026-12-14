import { expect, test } from '@playwright/test';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { SETTINGS_FILE_NAME, launchApp, type LaunchedApp } from '../launch-app.js';

// P1.5-F3 (D21): the UI language follows Windows on first run, is saved in the profile, and
// the switch in Settings changes it. The window title stays 'مجرة' in both languages.

const APP_TITLE = 'مجرة';

/** The locale main saved in the profile, or null while there is no readable file yet. */
function savedLocale(launched: LaunchedApp): unknown {
  try {
    const file = path.join(launched.profileDir, SETTINGS_FILE_NAME);
    return (JSON.parse(readFileSync(file, 'utf8')) as { locale?: unknown }).locale ?? null;
  } catch {
    return null;
  }
}

for (const [locale, dir] of [
  ['ar', 'rtl'],
  ['en', 'ltr'],
] as const) {
  test(`launches in the saved locale ${locale} (${dir})`, async () => {
    const launched = await launchApp({ locale });
    try {
      const { page } = launched;
      await expect(page.locator('html')).toHaveAttribute('lang', locale);
      await expect(page.locator('html')).toHaveAttribute('dir', dir);
      await expect(page).toHaveTitle(APP_TITLE);
    } finally {
      await launched.close();
    }
  });
}

test('first run follows the Windows display language and saves it', async () => {
  const launched = await launchApp({ locale: 'system' });
  try {
    const { app, page } = launched;
    const first = await app.evaluate(({ app: electronApp }) => electronApp.getPreferredSystemLanguages()[0] ?? '');
    const expected = /^ar(?:$|[-_])/i.test(first) ? 'ar' : 'en';
    await expect(page.locator('html')).toHaveAttribute('lang', expected);
    await expect(page.locator('html')).toHaveAttribute('dir', expected === 'ar' ? 'rtl' : 'ltr');
    await expect.poll(() => savedLocale(launched)).toBe(expected);
  } finally {
    await launched.close();
  }
});

test('the Settings switch changes the language and saves it', async () => {
  const launched = await launchApp({ locale: 'ar' });
  try {
    const { page } = launched;
    // DESIGN.md F3: the language switch left the title bar for Settings, General.
    await expect(page.getByRole('button', { name: /أوقف كل البوتات/ })).toBeVisible();
    await page.keyboard.press('Control+KeyK');
    await page.getByRole('combobox', { name: 'الأوامر' }).fill('افتح الإعدادات');
    await page.keyboard.press('Enter');
    await page.getByRole('group', { name: 'اللغة' }).getByRole('button', { name: 'English' }).click();
    await expect(page.locator('html')).toHaveAttribute('dir', 'ltr');
    await expect(page.locator('html')).toHaveAttribute('lang', 'en');
    await expect.poll(() => savedLocale(launched)).toBe('en');

    await page.reload();
    await expect(page.locator('html')).toHaveAttribute('dir', 'ltr');
    await expect(page.getByRole('button', { name: /Stop all/ })).toBeVisible();
    await page.keyboard.press('Control+KeyK');
    await page.getByRole('combobox', { name: 'Commands' }).fill('Open settings');
    await page.keyboard.press('Enter');
    await expect(page.getByRole('group', { name: 'Language' }).getByRole('button', { name: 'English' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
  } finally {
    await launched.close();
  }
});
