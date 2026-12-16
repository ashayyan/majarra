import { expect, test } from '@playwright/test';

// Pixelify Sans is only the wordmark now (BRAND.md v0.2), which the 360px header hides, so the font never loads there.
const FAMILIES = ['IBM Plex Sans Arabic', 'Readex Pro Variable', 'Pixelify Sans Variable', 'Jersey 10'];

for (const theme of ['dark', 'light'] as const) {
  for (const width of [1280, 360]) {
    test(`shell ${theme} ${width}px: rtl, local fonts, no sideways scroll`, async ({ page }, info) => {
      const external: string[] = [];
      page.on('request', (r) => {
        const u = new URL(r.url());
        if (!['127.0.0.1', 'localhost'].includes(u.hostname) && u.protocol !== 'data:') external.push(r.url());
      });
      await page.addInitScript((t) => localStorage.setItem('majarra.theme', t), theme);
      await page.setViewportSize({ width, height: 800 });
      await page.goto('/');

      await expect(page.locator('html')).toHaveAttribute('dir', 'rtl');
      await expect(page.locator('html')).toHaveAttribute('lang', 'ar');
      await expect(page.locator('html')).toHaveAttribute('data-theme', theme);

      const loaded = await page.evaluate(async (families) => {
        await document.fonts.ready;
        const faces = [...document.fonts].filter((f) => f.status === 'loaded').map((f) => f.family.replace(/["']/g, ''));
        return families.filter((f) => !faces.includes(f));
      }, width === 360 ? FAMILIES.filter((f) => f !== 'Pixelify Sans Variable') : FAMILIES);
      expect(loaded, 'fonts not loaded').toEqual([]);

      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
      expect(overflow).toBeLessThanOrEqual(0);

      // UX-1: wide is three zones, 360 is one column with a strip of planets on top.
      await expect(page.locator('.shell')).toHaveClass(new RegExp(`shell--${width >= 1024 ? 'wide' : 'narrow'}`));
      const rail = await page.locator('.rail-galaxy').boundingBox();
      const main = await page.locator('main').boundingBox();
      if (width >= 1024) {
        expect(rail && main && rail.x > main.x, 'galaxy rail should sit on the right in RTL').toBe(true);
      } else {
        expect(rail && main && rail.y < main.y, 'planet strip should sit above the thread').toBe(true);
      }
      // Kill switch: always in the header, never pushed off screen.
      const stop = await page.getByRole('button', { name: 'أوقف كل البوتات' }).boundingBox();
      expect(stop && stop.x >= 0 && stop.x + stop.width <= width).toBe(true);

      expect(external).toEqual([]);
      await page.screenshot({ path: info.outputPath(`shell-${theme}-${width}.png`), fullPage: true });
    });
  }
}

test('Stop all bots is reachable by keyboard right after the header settings', async ({ page }) => {
  await page.goto('/');
  const stop = page.getByRole('button', { name: 'أوقف كل البوتات' });
  // The app mounts after the locale answer: wait for it before tabbing.
  await expect(stop).toBeVisible();
  for (let i = 0; i < 5; i += 1) await page.keyboard.press('Tab');
  await expect(stop).toBeFocused();
  expect(await stop.evaluate((el) => getComputedStyle(el).outlineWidth)).toBe('2px');
});

test('English is left to right with the galaxy rail on the left', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('/');
  await page.getByRole('group', { name: 'اللغة' }).getByRole('button', { name: 'English' }).click();
  await expect(page.locator('html')).toHaveAttribute('dir', 'ltr');
  await expect(page.getByRole('navigation', { name: 'Galaxy' })).toBeVisible();
  await expect(page.getByText('You have no bots yet. Suhail can make a starter team for you.')).toBeVisible();
  const rail = await page.locator('.rail-galaxy').boundingBox();
  const main = await page.locator('main').boundingBox();
  expect(rail && main && rail.x < main.x).toBe(true);
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
});

test('theme toggle has a visible gold focus ring from the keyboard', async ({ page }) => {
  await page.goto('/');
  const toggle = page.getByRole('button', { name: 'الوضع الفاتح' });
  // The app mounts after the locale answer (D21), which can come after load: a Tab before it has
  // nothing to land on and leaves the page. Wait for the toggle before tabbing.
  await expect(toggle).toBeVisible();
  await page.keyboard.press('Tab');
  await expect(toggle).toBeFocused();
  const outline = await toggle.evaluate((el) => getComputedStyle(el).outlineWidth);
  expect(outline).toBe('2px');
  await page.keyboard.press('Enter');
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
});
