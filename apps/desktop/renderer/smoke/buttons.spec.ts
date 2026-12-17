import { expect, test, type Page } from '@playwright/test';

// UX-11 (DESIGN.md F4, STYLE.md §6): one gold primary per view at most. Gold leads to the one
// thing to do next; a second gold button on the same screen means neither leads.
async function visiblePrimaries(page: Page): Promise<string[]> {
  return page.locator('.btn-primary:visible').evaluateAll((els) => els.map((e) => (e.textContent ?? '').trim()));
}

test('every main view shows at most one primary button', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('/');
  await expect(page.getByRole('button', { name: 'أوقف كل البوتات' })).toBeVisible();
  expect((await visiblePrimaries(page)).length, 'home').toBeLessThanOrEqual(1);

  const places = page.getByRole('list', { name: 'الاستهلاك والتطبيقات والإعدادات' });
  for (const name of ['الاستهلاك', 'التطبيقات المتصلة', 'الإعدادات']) {
    await places.getByRole('button', { name }).click();
    await expect(page.getByRole('heading', { level: 2, name })).toBeVisible();
    const tabs = page.locator('main [role="tablist"] [role="tab"]');
    const count = await tabs.count();
    for (let i = 0; i < Math.max(count, 1); i++) {
      if (count > 0) await tabs.nth(i).click();
      const label = count > 0 ? `${name} / ${(await tabs.nth(i).textContent())?.trim()}` : name;
      expect((await visiblePrimaries(page)).length, `${label}: ${(await visiblePrimaries(page)).join(', ')}`).toBeLessThanOrEqual(1);
    }
  }
});
