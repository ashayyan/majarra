import { expect, test } from '@playwright/test';
import { launchApp } from '../launch-app.js';

// UX-12 (DESIGN.md §5-6, F9, F13) in the real app: Settings are rows with switches, words on the
// start side and the switch on the end side, and switches still save through main. Connected apps
// opens on the app list; adding by a server address is the last row, folded.

const PLACES = 'الاستهلاك والتطبيقات والإعدادات';

test('Settings: switch rows on every tab, and switches save', async () => {
  const launched = await launchApp({ locale: 'ar' });
  try {
    const { page } = launched;
    await expect(page.getByRole('button', { name: /أوقف كل البوتات/ })).toBeVisible();
    await page.getByRole('list', { name: PLACES }).getByRole('button', { name: 'الإعدادات' }).click();
    await expect(page.getByRole('heading', { level: 2, name: 'الإعدادات' })).toBeVisible();

    const tabs = page.locator('main [role="tablist"] [role="tab"]');
    const count = await tabs.count();
    expect(count).toBeGreaterThan(1);
    let seen = 0;
    for (let i = 0; i < count; i++) {
      await tabs.nth(i).click();
      const switches = page.locator('main [role="tabpanel"]:visible').getByRole('switch');
      for (let k = 0; k < (await switches.count()); k++) {
        const sw = switches.nth(k);
        if (!(await sw.isVisible())) continue;
        // Arabic: the end side is the left, so the switch sits left of its words.
        const words = sw.locator('xpath=..').locator('span').first();
        const [box, text] = await Promise.all([sw.boundingBox(), words.boundingBox()]);
        expect(box && text && box.x + box.width <= text.x + 1, `switch ${k} on tab ${i} sits on the end side`).toBe(true);
        seen++;
      }
    }
    expect(seen).toBeGreaterThan(5);

    // Plain on/off settings flip, save, and flip back.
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
  } finally {
    await launched.close();
  }
});

test('Connected apps: the list comes first; the address row is last and folded', async () => {
  const launched = await launchApp({ locale: 'ar' });
  try {
    const { page } = launched;
    await expect(page.getByRole('button', { name: /أوقف كل البوتات/ })).toBeVisible();
    await page.getByRole('list', { name: PLACES }).getByRole('button', { name: 'التطبيقات المتصلة' }).click();
    await expect(page.getByRole('heading', { level: 2, name: 'التطبيقات المتصلة' })).toBeVisible();
    const address = page.getByLabel('عنوان خادم التطبيق');
    await expect(address).toBeHidden();
    const panel = page.locator('main [role="tabpanel"]:visible');
    await expect(panel.locator(':scope > *').last()).toHaveClass(/connections-add-fold/);
    await panel.locator('.connections-add-fold > summary').click();
    await expect(address).toBeVisible();
    await address.fill('https://mcp.example.org/mcp');
    await expect(address).toHaveValue('https://mcp.example.org/mcp');
  } finally {
    await launched.close();
  }
});
