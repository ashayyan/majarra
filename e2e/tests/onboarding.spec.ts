import { expect, test } from '@playwright/test';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { SETTINGS_FILE_NAME, launchApp, type LaunchedApp } from '../launch-app.js';
import { say } from '../team.js';

// P5-F2: a fresh profile opens on the first-run welcome; finishing it is saved
// in the profile (main's settings.json), so the next launch on the same profile opens on the shell.

/** The onboarding state main saved in the profile, or null while there is none. */
function savedOnboarding(launched: LaunchedApp): unknown {
  try {
    const file = path.join(launched.profileDir, SETTINGS_FILE_NAME);
    return (JSON.parse(readFileSync(file, 'utf8')) as { onboarding?: unknown }).onboarding ?? null;
  } catch {
    return null;
  }
}

test('a fresh profile shows onboarding once', async () => {
  const launched = await launchApp({ onboarding: 'fresh' });
  try {
    const { page } = launched;
    const dialog = page.getByRole('dialog', { name: say('onbLabel') });
    await expect(dialog).toBeVisible();
    await expect(dialog.getByRole('heading', { level: 2, name: say('onbMeetTitle') })).toBeFocused();
    await expect(dialog.getByText(say('onbProgress', { n: '1', total: '4' }))).toBeVisible();

    // Skip it (Escape asks first); main saves that it is done.
    await page.keyboard.press('Escape');
    await dialog.getByRole('button', { name: say('onbSkipYes') }).click();
    await expect(dialog).toHaveCount(0);
    await expect.poll(() => savedOnboarding(launched)).toEqual({ done: true, step: 'meet' });

    // Same profile, next start (a reload asks main again): the shell, no welcome.
    await page.reload();
    await expect(page.locator('section.threads')).toHaveAttribute('aria-busy', 'false');
    await expect(page.getByRole('dialog', { name: say('onbLabel') })).toHaveCount(0);
  } finally {
    await launched.close();
  }
});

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
