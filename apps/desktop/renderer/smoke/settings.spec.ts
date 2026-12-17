import { expect, test, type Page } from '@playwright/test';

// UX-12 (DESIGN.md §5-6, F9, F13): Settings are rows with switches, words on the start side and
// the switch on the end side; every switch still saves. Connected apps opens on the app list;
// adding by a server address is the last row, folded, and still connects.

async function open(page: Page, name: string) {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('/');
  await expect(page.getByRole('button', { name: 'أوقف كل البوتات' })).toBeVisible();
  await page.getByRole('list', { name: 'الاستهلاك والتطبيقات والإعدادات' }).getByRole('button', { name }).click();
  await expect(page.getByRole('heading', { level: 2, name })).toBeVisible();
}

test('Settings: each on/off setting is a row with its switch on the end side, and switches save', async ({ page }) => {
  await open(page, 'الإعدادات');
  const tabs = page.locator('main [role="tablist"] [role="tab"]');
  const count = await tabs.count();
  expect(count).toBeGreaterThan(0);
  let seen = 0;
  for (let i = 0; i < count; i++) {
    await tabs.nth(i).click();
    const switches = page.locator('main [role="tabpanel"]:visible').getByRole('switch');
    const n = await switches.count();
    for (let k = 0; k < n; k++) {
      const sw = switches.nth(k);
      if (!(await sw.isVisible())) continue;
      // RTL: the end side is the left. The switch sits left of its words.
      const words = sw.locator('xpath=..').locator('span').first();
      const [box, text] = await Promise.all([sw.boundingBox(), words.boundingBox()]);
      expect(box && text && box.x + box.width <= text.x + 1, `switch ${k} on tab ${i} sits on the end side`).toBe(true);
      seen++;
    }
  }
  expect(seen).toBeGreaterThan(5);

  // Plain on/off settings flip and stay flipped (each saves through its section).
  const flip = async (tab: string, name: string) => {
    await page.getByRole('tab', { name: tab }).click();
    const sw = page.getByRole('switch', { name });
    const before = await sw.isChecked();
    await sw.click();
    await expect(sw, name).toBeChecked({ checked: !before });
    await sw.click();
    await expect(sw, name).toBeChecked({ checked: before });
  };
  await flip('عام', 'التاريخ الهجري');
  await flip('عام', 'واصل العمل بعد إغلاق النافذة');
  await flip('عام', 'أعطني موجزًا صباحيًا');
  await flip('البوتات والأمان', 'السماح للبوتات بإشراك بعضها');
  await flip('البوتات والأمان', 'اقتراح ما يُحفظ بعد كل محادثة');
  await flip('متقدم', 'التحقق من النسخ الجديدة');
});

test('Connected apps: the list comes first, and the folded address row still connects', async ({ page }) => {
  await open(page, 'التطبيقات المتصلة');
  const fold = page.locator('.connections-add-fold');
  const address = page.getByLabel('عنوان خادم التطبيق');
  await expect(address).toBeHidden();
  const gallery = await page.locator('main [role="tabpanel"]:visible > *').first().boundingBox();
  const foldBox = await fold.boundingBox();
  expect(gallery && foldBox && gallery.y < foldBox.y).toBe(true);
  await fold.locator('summary').click();
  await address.fill('https://mcp.example.org/mcp');
  await fold.getByRole('button', { name: 'اتصل' }).click();
  await expect(page.locator('[data-connection]').filter({ hasText: 'mcp.example.org' })).toHaveCount(1);
});
