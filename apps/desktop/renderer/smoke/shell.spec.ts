import { expect, test } from '@playwright/test';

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
      }, FAMILIES);
      expect(loaded, 'fonts not loaded').toEqual([]);

      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
      expect(overflow).toBeLessThanOrEqual(0);

      if (width >= 768) {
        const side = await page.locator('aside').boundingBox();
        const main = await page.locator('main').boundingBox();
        expect(side && main && side.x > main.x, 'sidebar should sit on the right in RTL').toBe(true);
      }

      expect(external).toEqual([]);
      await page.screenshot({ path: info.outputPath(`shell-${theme}-${width}.png`), fullPage: true });
    });
  }
}

test('theme toggle has a visible gold focus ring from the keyboard', async ({ page }) => {
  await page.goto('/');
  await page.keyboard.press('Tab');
  const toggle = page.getByRole('button', { name: 'الوضع الفاتح' });
  await expect(toggle).toBeFocused();
  const outline = await toggle.evaluate((el) => getComputedStyle(el).outlineWidth);
  expect(outline).toBe('4px');
  await page.keyboard.press('Enter');
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
});
