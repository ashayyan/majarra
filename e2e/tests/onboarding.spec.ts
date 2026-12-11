import { expect, test } from '@playwright/test';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { SETTINGS_FILE_NAME, launchApp, type LaunchedApp } from '../launch-app.js';

// P5-F2: a fresh profile opens on the first-run welcome in the UI language; finishing it is saved
// in the profile (main's settings.json), so the next launch on the same profile opens on the shell.

const WORDS = {
  ar: { dialog: 'أهلًا بك في مجرة', heading: 'سهيل يدلّك على الطريق', progress: 'الخطوة 1 من 4', skip: 'تخطَّ الترحيب', skipIt: 'تخطَّه', dir: 'rtl' },
  en: { dialog: 'Welcome to Majarra', heading: 'Suhail will guide you', progress: 'Step 1 of 4', skip: 'Skip the welcome', skipIt: 'Skip it', dir: 'ltr' },
} as const;

/** The onboarding state main saved in the profile, or null while there is none. */
function savedOnboarding(launched: LaunchedApp): unknown {
  try {
    const file = path.join(launched.profileDir, SETTINGS_FILE_NAME);
    return (JSON.parse(readFileSync(file, 'utf8')) as { onboarding?: unknown }).onboarding ?? null;
  } catch {
    return null;
  }
}

for (const locale of ['ar', 'en'] as const) {
  const w = WORDS[locale];
  test(`fresh profile in ${locale} shows onboarding once`, async () => {
    const launched = await launchApp({ locale, onboarding: 'fresh' });
    try {
      const { page } = launched;
      await expect(page.locator('html')).toHaveAttribute('dir', w.dir);
      const dialog = page.getByRole('dialog', { name: w.dialog });
      await expect(dialog).toBeVisible();
      await expect(dialog.getByRole('heading', { level: 2, name: w.heading })).toBeFocused();
      await expect(dialog.getByText(w.progress)).toBeVisible();

      // Skip it (Escape asks first); main saves that it is done.
      await page.keyboard.press('Escape');
      await dialog.getByRole('button', { name: w.skipIt }).click();
      await expect(dialog).toHaveCount(0);
      await expect.poll(() => savedOnboarding(launched)).toEqual({ done: true, step: 'meet' });

      // Same profile, next start (a reload asks main again): the shell, no welcome.
      await page.reload();
      await expect(page.locator('section.threads')).toHaveAttribute('aria-busy', 'false');
      await expect(page.getByRole('dialog', { name: w.dialog })).toHaveCount(0);
    } finally {
      await launched.close();
    }
  });
}

test('the default launch marks onboarding done, so other specs open on the shell', async () => {
  const launched = await launchApp();
  try {
    await expect(launched.page.locator('section.threads')).toHaveAttribute('aria-busy', 'false');
    await expect(launched.page.getByRole('dialog')).toHaveCount(0);
    expect(savedOnboarding(launched)).toEqual({ done: true, step: 'meet' });
  } finally {
    await launched.close();
  }
});
