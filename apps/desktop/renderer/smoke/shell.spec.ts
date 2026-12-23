import { expect, test } from '@playwright/test';

// Pixelify Sans is only the wordmark now (BRAND.md v0.2), which the 360px header hides, so the font never loads there.
// Jersey 10 left the title bar with the pixel numbers (DESIGN.md F3); the usage screen still loads it.
const FAMILIES = ['IBM Plex Sans', 'Readex Pro Variable', 'Pixelify Sans Variable'];
for (const width of [1280, 360]) {
  test(`shell ${width}px: local fonts, rail on the left, no sideways scroll`, async ({ page }, info) => {
    const external: string[] = [];
    page.on('request', (r) => {
      const u = new URL(r.url());
      if (!['127.0.0.1', 'localhost'].includes(u.hostname) && u.protocol !== 'data:') external.push(r.url());
    });
    await page.setViewportSize({ width, height: 800 });
    await page.goto('/');
    await expect(page.getByRole('button', { name: 'Stop all bots' })).toBeVisible();
    await expect(page.getByRole('navigation', { name: 'Galaxy' })).toBeAttached();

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
      expect(rail && main && rail.x < main.x, 'galaxy rail should sit on the left').toBe(true);
    } else {
      expect(rail && main && rail.y < main.y, 'planet strip should sit above the thread').toBe(true);
    }
    // Kill switch: always in the header, never pushed off screen.
    const stop = await page.getByRole('button', { name: 'Stop all bots' }).boundingBox();
    expect(stop && stop.x >= 0 && stop.x + stop.width <= width).toBe(true);
    if (width >= 1024) await expect(page.getByText('You have no bots yet. Suhail can make a starter team for you.')).toBeVisible();

    expect(external).toEqual([]);
    await page.screenshot({ path: info.outputPath(`shell-${width}.png`), fullPage: true });
  });
}

test('Stop all bots is reachable by keyboard right after Commands, the title bar’s first stops', async ({ page }) => {
  await page.goto('/');
  const stop = page.getByRole('button', { name: 'Stop all bots' });
  // Wait for the app to mount before tabbing.
  await expect(stop).toBeVisible();
  for (let i = 0; i < 3 && !(await stop.evaluate((el) => el === document.activeElement)); i += 1) await page.keyboard.press('Tab');
  await expect(stop).toBeFocused();
  expect(await stop.evaluate((el) => getComputedStyle(el).outlineWidth)).toBe('2px');
});

test('Commands has a visible gold focus ring from the keyboard and opens the palette', async ({ page }) => {
  // Below 1024 px the title bar keeps Commands; wider, the rail's search takes its place.
  await page.setViewportSize({ width: 900, height: 800 });
  await page.goto('/');
  const commands = page.locator('header.topbar').getByRole('button', { name: /Commands/ });
  await expect(commands).toBeVisible();
  for (let i = 0; i < 2 && !(await commands.evaluate((el) => el === document.activeElement)); i += 1) await page.keyboard.press('Tab');
  await expect(commands).toBeFocused();
  expect(await commands.evaluate((el) => getComputedStyle(el).outlineWidth)).toBe('2px');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('dialog', { name: 'Commands' })).toBeVisible();
});

// UX-9 (DESIGN.md F3): the title bar is one row at 1280, 720 and 390; Stop all stays on screen.
for (const width of [1280, 720, 390]) {
  test(`title bar ${width}px: one row, Stop all on screen, no sideways scroll`, async ({ page }) => {
    await page.setViewportSize({ width, height: 800 });
    await page.goto('/');
    const stop = page.getByRole('button', { name: 'Stop all bots' });
    await expect(stop).toBeVisible();
    const box = await stop.boundingBox();
    expect(box && box.x >= 0 && box.x + box.width <= width).toBe(true);
    // One row: the mark, the cost chip, Commands and Stop all share one centre line.
    const centres = await page.locator('header.topbar').evaluate((bar) =>
      [...bar.querySelectorAll('.brand-mark, .kpi-today, .btn-palette, .btn-stop')]
        .map((el) => el.getBoundingClientRect())
        .filter((r) => r.width > 0)
        .map((r) => Math.round(r.top + r.height / 2)),
    );
    expect(centres).toHaveLength(width >= 1024 ? 3 : 4);
    expect(Math.max(...centres) - Math.min(...centres)).toBeLessThanOrEqual(2);
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(overflow).toBeLessThanOrEqual(0);
  });
}

// UX-9 (DESIGN.md §4, F11): the wide rail starts with search and New chat, folds its sections and ends with the places.
test('the wide rail: search opens the palette, Bots folds and stays folded', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('/');
  const rail = page.getByRole('navigation', { name: 'Galaxy' });
  await rail.getByRole('button', { name: 'Search or command' }).click();
  await expect(page.getByRole('dialog', { name: 'Commands' })).toBeVisible();
  await page.keyboard.press('Escape');
  // Without the desktop bridge there is no chat to start, so the rail offers no New chat.
  await expect(rail.getByRole('button', { name: 'New chat' })).toHaveCount(0);

  const fold = rail.getByRole('button', { name: 'Bots' });
  await expect(fold).toHaveAttribute('aria-expanded', 'true');
  const hint = page.locator('.rail-bots > :not(.rail-bots-head):not([role="status"])').first();
  await expect(hint).toBeVisible();
  await fold.click();
  await expect(fold).toHaveAttribute('aria-expanded', 'false');
  await expect(hint).toBeHidden();
  await page.reload();
  await expect(page.getByRole('navigation', { name: 'Galaxy' }).getByRole('button', { name: 'Bots' })).toHaveAttribute('aria-expanded', 'false');

  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(0);
});

// UX-9 (DESIGN.md §4): below 720 px the full rail opens as a drawer from the title bar's Menu.
test('390: Menu opens the rail drawer; Esc closes it and gives focus back', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 800 });
  await page.goto('/');
  const menu = page.locator('header.topbar').getByRole('button', { name: 'Menu' });
  await expect(menu).toBeVisible();
  await expect(page.locator('header.topbar').getByRole('button', { name: /Stop all/ })).toBeInViewport();
  // The planet rail's titles are hidden here, so they are plain titles: no invisible fold buttons to tab to.
  await expect(page.locator('.shell .rail-fold')).toHaveCount(0);
  await menu.click();
  const drawer = page.getByRole('dialog', { name: 'Menu' });
  await expect(drawer).toBeVisible();
  await expect(drawer.getByRole('button', { name: 'Search or command' })).toBeVisible();
  // Shortcuts stand down while the drawer is open: nothing opens behind it.
  await page.keyboard.press('Control+Slash');
  await page.keyboard.press('Control+KeyK');
  await expect(page.getByRole('dialog')).toHaveCount(1);
  const box = await drawer.boundingBox();
  expect(box && box.x >= 0 && box.x + box.width <= 390).toBe(true);
  // The drawer sits on the left.
  expect(box?.x).toBe(0);
  await page.keyboard.press('Escape');
  await expect(drawer).toHaveCount(0);
  await expect(menu).toBeFocused();
  // Navigating from the drawer closes it.
  await menu.click();
  await drawer.getByRole('button', { name: 'Search or command' }).click();
  await expect(drawer).toHaveCount(0);
  await expect(page.getByRole('dialog', { name: 'Commands' })).toBeVisible();
  await page.keyboard.press('Escape');
  // Closing the palette doesn't bring the drawer back; a fold keeps it open.
  await expect(drawer).toHaveCount(0);
  await menu.click();
  await drawer.getByRole('button', { name: 'Bots' }).click();
  await expect(drawer).toBeVisible();
  await page.keyboard.press('Escape');
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(0);
});

test('720 and wider: no Menu, the rail is on screen', async ({ page }) => {
  for (const width of [720, 1280]) {
    await page.setViewportSize({ width, height: 800 });
    await page.goto('/');
    await expect(page.locator('header.topbar').getByRole('button', { name: 'Menu' })).toHaveCount(0);
    await expect(page.getByRole('navigation', { name: 'Galaxy' })).toBeVisible();
  }
});
