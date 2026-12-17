import { expect, test } from '@playwright/test';

// Dec 17 tidy-up: Skills, Attach and the mode and model picks fold into one "+" menu, so the
// composer's row stays "+", the mic and Send, and Send never wraps onto a line of its own.
for (const width of [360, 1280]) {
  test(`composer ${width}px: "+" and Send share one row`, async ({ page }) => {
    await page.setViewportSize({ width, height: 800 });
    await page.goto('/');
    const send = page.locator('.chat-actions button[type="submit"]');
    const plus = page.locator('.chat-actions .chat-menu > button');
    await expect(send).toBeVisible();
    await expect(plus).toHaveText('+');
    await expect(plus).toHaveAttribute('aria-label', /.+/);
    const [a, b] = await Promise.all([send.boundingBox(), plus.boundingBox()]);
    expect(a && b && Math.abs(a.y - b.y) < 4, `send at ${a?.y}, + at ${b?.y}`).toBe(true);
    // The picks for a new chat wait in the menu.
    await expect(page.locator('.chat-picks')).toHaveCount(0);
    await plus.click();
    await page.getByRole('menuitemcheckbox', { name: 'الوضع والنموذج' }).click();
    await expect(page.getByRole('combobox').first()).toBeVisible();
  });
}
