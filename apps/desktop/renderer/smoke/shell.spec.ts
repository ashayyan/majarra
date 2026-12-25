import { expect, test, type Page } from '@playwright/test';
import en from '../src/i18n/en.json' with { type: 'json' };
import { sampleOffers } from '../src/mockBridge';
import { sampleApp } from './sampleApp';
import { openSide, side } from './side';

// The shell with no desktop bridge: its three columns and what each width does with them. The work
// panel and Stop all need a chat that runs (runpanel.spec.ts).

const overflow = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
const box = async (page: Page, selector: string) => {
  const b = await page.locator(selector).boundingBox();
  if (!b) throw new Error(`${selector} is not on screen`);
  return b;
};

// JetBrains Mono loads with the first code or command on screen, so an empty app has only the interface font.
const FAMILIES = ['Mona Sans Variable'];
for (const width of [1440, 1000, 390, 360]) {
  test(`shell ${width}px: local fonts, columns in their places, no sideways scroll`, async ({ page }, info) => {
    const external: string[] = [];
    page.on('request', (r) => {
      const u = new URL(r.url());
      if (!['127.0.0.1', 'localhost'].includes(u.hostname) && u.protocol !== 'data:') external.push(r.url());
    });
    await page.setViewportSize({ width, height: 800 });
    await page.goto('/');
    await expect(page.locator('.title-bar')).toBeVisible();
    const loaded = await page.evaluate(async (families) => {
      await document.fonts.ready;
      const faces = [...document.fonts].filter((f) => f.status === 'loaded').map((f) => f.family.replace(/["']/g, ''));
      return families.filter((f) => !faces.includes(f));
    }, FAMILIES);
    expect(loaded, 'fonts not loaded').toEqual([]);
    expect(await overflow(page)).toBeLessThanOrEqual(0);

    const layout = width >= 1100 ? 'wide' : width >= 760 ? 'compact' : 'narrow';
    await expect(page.locator('.shell')).toHaveClass(new RegExp(`shell--${layout}`));
    const main = await box(page, '.content');
    if (layout === 'narrow') {
      await expect(side(page)).toBeHidden();
      expect(main).toMatchObject({ x: 0, y: 0, width, height: 800 });
    } else {
      expect(await box(page, '.side')).toMatchObject({ x: 0, width: 268, height: 800 });
      expect(main.x).toBe(268);
      expect(main.x + main.width).toBe(width - 8);
      await expect(page.locator('.title-bar').getByRole('button', { name: 'Menu' })).toHaveCount(0);
    }
    expect(external).toEqual([]);
    await page.screenshot({ path: info.outputPath(`shell-${width}.png`) });
  });
}

test('Tab starts at search, with a focus ring you can see, and Enter opens the palette', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('/');
  const search = side(page).getByRole('button', { name: 'Search or command' });
  await expect(search).toBeVisible();
  await page.keyboard.press('Tab');
  await expect(search).toBeFocused();
  expect(await search.evaluate((el) => getComputedStyle(el).outlineWidth)).toBe('2px');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('dialog', { name: 'Commands' })).toBeVisible();
});

test('Bots folds from its title and stays folded', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('/');
  // Without the desktop bridge there is no chat to start, so the sidebar offers no New chat.
  await expect(side(page).getByRole('button', { name: 'New chat' })).toHaveCount(0);
  const fold = side(page).getByRole('button', { name: 'Bots' });
  await expect(fold).toHaveAttribute('aria-expanded', 'true');
  const empty = side(page).getByText('You have no bots yet.', { exact: false });
  await expect(empty).toBeVisible();
  await fold.click();
  await expect(fold).toHaveAttribute('aria-expanded', 'false');
  await expect(empty).toBeHidden();
  await page.reload();
  await expect(side(page).getByRole('button', { name: 'Bots' })).toHaveAttribute('aria-expanded', 'false');
});

test('390: Menu opens the sidebar as a drawer; Esc closes it and gives focus back', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 800 });
  await page.goto('/');
  const menu = page.locator('.title-bar').getByRole('button', { name: 'Menu' });
  await openSide(page);
  const drawer = page.getByRole('dialog', { name: 'Menu' });
  await expect(drawer).toBeVisible();
  await expect(drawer.getByRole('button').first()).toBeFocused();
  // Shortcuts stand down while the drawer is open: nothing opens behind it.
  await page.keyboard.press('Control+Slash');
  await page.keyboard.press('Control+KeyK');
  await expect(page.getByRole('dialog')).toHaveCount(1);
  // It ends on the left edge, inside the window, with the app still showing beside it.
  await expect.poll(async () => (await drawer.boundingBox())?.x).toBe(0);
  expect((await drawer.boundingBox())?.width).toBeLessThan(390);
  await page.keyboard.press('Escape');
  await expect(drawer).toHaveCount(0);
  await expect(menu).toBeFocused();
  // Going somewhere from the drawer closes it, and closing that does not bring it back.
  await menu.click();
  await drawer.getByRole('button', { name: 'Search or command' }).click();
  await expect(drawer).toHaveCount(0);
  await expect(page.getByRole('dialog', { name: 'Commands' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  // A fold keeps it open.
  await menu.click();
  await drawer.getByRole('button', { name: 'Bots' }).click();
  await expect(drawer).toBeVisible();
  await page.keyboard.press('Escape');
  expect(await overflow(page)).toBeLessThanOrEqual(0);
});

test('200 percent zoom of a 1280 by 720 window: everything is reachable and nothing is cut', async ({ page }) => {
  // Zoom halves the CSS size of the window.
  await page.setViewportSize({ width: 640, height: 360 });
  await page.goto('/');
  await openSide(page);
  const foot = page.getByRole('dialog', { name: 'Menu' }).getByRole('button').last();
  await foot.scrollIntoViewIfNeeded();
  await expect(foot).toBeInViewport({ ratio: 1 });
  expect(await overflow(page)).toBeLessThanOrEqual(0);
});

// 640 by 360 is 1280 by 720 at 200 percent zoom.
for (const [width, height] of [[1440, 900], [720, 450], [640, 360], [390, 844], [360, 640]] as const) {
  test(`${width} by ${height}: an offer leaves the message box and Send their room, on Home and in a chat`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await sampleApp(page, { offers: [...sampleOffers(new Date()), { key: 'mail:third', source: 'mail', title: 'Rent is due', at: null }] });
    await page.goto('/');
    // The moon the sample earned comes first: put it away, as a person would.
    await page.locator('.trophy-unlock').getByRole('button', { name: en.trophyDismiss }).click();
    const tray = page.locator('.app-notices');
    const clear = async () => {
      const send = page.locator('.chat-composer:visible');
      await expect(tray.getByRole('button', { name: en.noticesMoreLabel.replace('{count}', '2') })).toBeInViewport({ ratio: 1 });
      await expect(send).toBeInViewport({ ratio: 1 });
      const [notice, message] = [await box(page, '.app-notices'), await send.boundingBox()];
      if (!message) throw new Error('no message box');
      expect(width < 760 ? message.y + message.height <= notice.y : message.x >= notice.x + notice.width, 'the notice covers the message box').toBe(true);
      if (width < 760) expect(notice.height).toBeLessThanOrEqual(104);
    };
    await clear();
    await (await openSide(page)).getByRole('button', { name: /^Launch plan for version one/ }).first().click();
    await expect(page.locator('.chat-head')).toBeVisible();
    await clear();
  });
}

test('1280 by 800: three recent chats are in sight, and a notice moves none of the places', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await sampleApp(page);
  await page.goto('/');
  const places = () => box(page, '.side-foot');
  const notice = page.locator('.app-notices');
  await expect(notice).toBeVisible();
  const [before, tray] = [await places(), await box(page, '.app-notices')];
  expect(tray.y + tray.height).toBeLessThanOrEqual(before.y);
  // More opens over the notice, and can be used.
  await side(page).getByRole('button', { name: en.sideMore, exact: true }).click();
  await page.getByRole('menuitem', { name: en.trophiesTitle }).click({ trial: true });
  await page.keyboard.press('Escape');
  await notice.getByRole('button', { name: en.trophyDismiss }).click();
  await expect(notice).toBeHidden();
  expect(await places()).toEqual(before);
  for (const n of [0, 1, 2]) await expect(side(page).locator('.thread-pick').nth(n)).toBeInViewport({ ratio: 1 });
});

test('in a Windows contrast theme a button, a dialog and what is chosen still have an edge', async ({ page }) => {
  await page.emulateMedia({ forcedColors: 'active' });
  await sampleApp(page);
  await page.goto('/');
  const edge = (el: Element) => getComputedStyle(el).borderTopWidth;
  const ring = (el: Element) => getComputedStyle(el).outlineStyle;
  const goal = page.locator('.chat-composer').getByRole('button', { name: en.agentsGoalMode, exact: true });
  await goal.click();
  await page.mouse.move(0, 0);
  await page.locator('.chat-composer textarea').focus();
  await expect(goal).toHaveAttribute('aria-pressed', 'true');
  expect(await goal.evaluate(ring)).toBe('solid');
  expect(await page.locator('.chat-send').evaluate(edge)).toBe('2px');
  await (await openSide(page)).getByRole('button', { name: en.botNew }).first().click();
  const dialog = page.getByRole('dialog');
  await expect(dialog).toBeVisible();
  expect(await dialog.evaluate(edge)).toBe('1px');
  expect(await dialog.locator('.btn-primary').evaluate(edge)).toBe('2px');
  expect(await dialog.locator('.planet-choice[aria-checked="true"]').evaluate(ring)).toBe('solid');
});
