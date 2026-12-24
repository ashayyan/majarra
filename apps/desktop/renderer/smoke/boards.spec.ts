import { expect, test, type Locator, type Page } from '@playwright/test';
import { SAMPLE_BOARD } from '../src/mock/boards';
import { expectNoAxeViolations } from './axe';
import { boardsApp, openVisuals } from './boardsApp';
import { openSide } from './side';

// Boards with a real pointer and real layout: what a unit test cannot show.
const BOARD = SAMPLE_BOARD.id;
const THREAD = '3f1c2a8e-6b1d-4c1e-9f3a-1a2b3c4d5e01';

async function openBoard(page: Page) {
  const app = await boardsApp(page);
  await page.goto('/');
  const nav = await openSide(page);
  await nav.getByRole('button', { name: 'Boards', exact: true }).click();
  await page.getByRole('button', { name: /^Shop at a glance/ }).click();
  await expect(tile(page, 'Sales by month')).toBeVisible();
  return app;
}
const tile = (page: Page, name: string) => page.getByRole('group', { name, exact: true });
const middle = async (of: Locator) => {
  const box = await of.boundingBox();
  if (!box) throw new Error('It is not on screen');
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
};
async function drag(page: Page, from: { x: number; y: number }, by: { x: number; y: number }, letGo = true) {
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(from.x + by.x / 2, from.y + by.y / 2, { steps: 4 });
  await page.mouse.move(from.x + by.x, from.y + by.y, { steps: 6 });
  if (letGo) await page.mouse.up();
}
const placed = (sent: Record<string, unknown>[]) => sent.flatMap((p) => p.changes as { op: string; tileId: string; place?: unknown }[]).filter((c) => c.op === 'place');

test('a tile is dragged by its head and the others make room; Undo puts all of it back', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  const { sent } = await openBoard(page);
  const sales = tile(page, 'Sales by month');
  const order = tile(page, 'How an order moves');
  const before = await order.boundingBox();
  await drag(page, await middle(sales.getByRole('heading')), { x: 484, y: 0 }, false);
  // It is under the pointer, and the tile that was there made room already.
  await expect(sales).toHaveAttribute('data-held', 'move');
  await expect(order).not.toHaveAttribute('data-place', '6,3,6,8');
  expect(sent('board.change')).toHaveLength(0);
  await page.mouse.up();
  await expect(sales).toHaveAttribute('data-place', '6,3,6,8');
  expect(placed(sent('board.change'))[0]).toMatchObject({ tileId: SAMPLE_BOARD.tiles[1]?.id, place: { x: 6, y: 3, w: 6, h: 8 } });
  expect(sent('board.change')).toHaveLength(1);
  await expect(page.getByRole('button', { name: 'Undo: Move Sales by month' })).toBeVisible();
  await page.keyboard.press('Control+z');
  await expect(sales).toHaveAttribute('data-place', '0,3,6,8');
  await expect.poll(async () => (await order.boundingBox())?.y).toBe(before?.y);
});

test('Escape lets a dragged tile go back, and nothing is saved', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  const { sent } = await openBoard(page);
  const sales = tile(page, 'Sales by month');
  await drag(page, await middle(sales.getByRole('heading')), { x: 300, y: 60 }, false);
  await page.keyboard.press('Escape');
  await expect(sales).not.toHaveAttribute('data-held', /./);
  await page.mouse.up();
  await expect(sales).toHaveAttribute('data-place', '0,3,6,8');
  await expect(page.getByRole('heading', { name: 'Shop at a glance' })).toBeVisible();
  expect(sent('board.change')).toHaveLength(0);
});

test('a tile gets another size by its corner, and its chart is drawn to it', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await openBoard(page);
  const sales = tile(page, 'Sales by month');
  const drawing = sales.locator('.viz-svg');
  const before = await drawing.boundingBox();
  await sales.hover();
  await drag(page, await middle(sales.locator('.tile-corner')), { x: -161, y: 80 });
  await expect(sales).toHaveAttribute('data-place', '0,3,4,10');
  await expect.poll(async () => Math.round((await drawing.boundingBox())?.width ?? 0)).toBeLessThan((before?.width ?? 0) - 120);
  await expect.poll(async () => Math.round((await drawing.boundingBox())?.height ?? 0)).toBeGreaterThan((before?.height ?? 0) + 60);
  // Dragging the corner selects no text.
  expect(await page.evaluate(() => String(getSelection()))).toBe('');
});

test('boxes are linked by a drag from one to the other, on the board itself', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  const { sent } = await openBoard(page);
  const order = tile(page, 'How an order moves');
  await order.getByRole('button', { name: /^Pack, / }).click();
  const dots = order.locator('.dg-dot');
  await expect(dots).toHaveCount(4);
  const from = await middle(dots.nth(2));
  const to = await middle(order.getByRole('button', { name: /^Remind, / }));
  await drag(page, from, { x: to.x - from.x, y: to.y - from.y });
  await expect.poll(() => sent('board.change').length).toBe(1);
  const [change] = sent('board.change')[0]?.changes as { op: string; contentRev: number; content: { links: { from: string; to: string }[] } }[];
  expect(change).toMatchObject({ op: 'content', contentRev: 1 });
  expect(change?.content.links).toHaveLength(4);
  expect(change?.content.links.at(-1)).toMatchObject({ from: 'pack', to: 'ask' });
});

test('a large diagram is all in sight, and Fit goes back to that', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  const { mock } = await openBoard(page);
  const nodes = Array.from({ length: 300 }, (_, i) => ({ id: `n${String(i)}`, label: `Step ${String(i)}`, shape: 'box' as const }));
  const links = nodes.slice(1).map(({ id }, i) => ({ from: `n${String(Math.floor(i / 3))}`, to: id, line: 'solid' as const, arrow: 'end' as const }));
  await mock.invoke('board.change', { boardId: BOARD, changes: [{ op: 'add', name: 'Family tree', content: { kind: 'diagram', direction: 'down', nodes, links } }] });
  const tree = tile(page, 'Family tree');
  await tree.scrollIntoViewIfNeeded();
  const outside = () =>
    page.evaluate(() => {
      const canvas = [...document.querySelectorAll('.dg-canvas')].at(-1);
      const room = canvas?.getBoundingClientRect();
      return room ? [...(canvas?.querySelectorAll('.dg-box') ?? [])].map((el) => el.getBoundingClientRect()).filter((b) => b.left < room.left || b.right > room.right || b.top < room.top || b.bottom > room.bottom).length : null;
    });
  await expect.poll(outside).toBe(0);
  await tree.getByRole('button', { name: 'More for Family tree' }).click();
  await page.getByRole('menuitem', { name: 'Open' }).click();
  await expect(page.getByRole('heading', { name: 'Family tree' })).toBeVisible();
  await expect.poll(outside).toBe(0);
  await page.getByRole('button', { name: 'Zoom in' }).click();
  await page.getByRole('button', { name: /fit to the window$/ }).click();
  await expect.poll(outside).toBe(0);
});

for (const width of [360, 1280]) {
  test(`the page scrolls with the wheel over any tile at ${String(width)} px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 600 });
    await openBoard(page);
    const top = () => page.evaluate(() => document.querySelector('.content-body')?.scrollTop ?? 0);
    for (const name of ['Sales by month', 'How an order moves']) {
      await page.evaluate(() => document.querySelector('.content-body')?.scrollTo(0, 0));
      const body = tile(page, name).locator('.tile-body');
      await body.scrollIntoViewIfNeeded();
      const before = await top();
      const at = await middle(body);
      await page.mouse.move(at.x, at.y);
      await page.mouse.wheel(0, 60);
      await expect.poll(top, { message: name }).toBeGreaterThan(before + 40);
    }
  });
}

test('a finger on a tile scrolls the page', async ({ browser }) => {
  const context = await browser.newContext({ viewport: { width: 360, height: 640 }, hasTouch: true, isMobile: true });
  const page = await context.newPage();
  await openBoard(page);
  const top = () => page.evaluate(() => document.querySelector('.content-body')?.scrollTop ?? 0);
  const cdp = await context.newCDPSession(page);
  for (const [name, part] of [['Sales by month', '.tile-body'], ['How an order moves', '.dg-box']] as const) {
    const on = tile(page, name).locator(part).first();
    await on.scrollIntoViewIfNeeded();
    const before = await top();
    const { x, y } = await middle(on);
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] });
    for (let i = 1; i <= 8; i++) await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x, y: y - i * 20 }] });
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    await expect.poll(top, { message: name }).toBeGreaterThan(before + 60);
  }
  await context.close();
});

test('a long name of one word wraps, and nothing is wider than a phone', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 800 });
  const { mock } = await openBoard(page);
  await mock.invoke('board.rename', { boardId: BOARD, name: 'Lighthouse'.repeat(8) });
  await expect(page.getByRole('heading', { name: 'Lighthouse'.repeat(8) })).toBeVisible();
  await expect.poll(() => page.evaluate(() => [...document.querySelectorAll('.content-body')].map((el) => el.scrollWidth - el.clientWidth))).toEqual([0]);
});

test("a bot's page makes no request until the person shows it, and then only for its frame", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  const { mock, sent } = await openBoard(page);
  const asked: string[] = [];
  await mock.invoke('board.change', { boardId: BOARD, changes: [{ op: 'add', name: 'Price game', content: { kind: 'page', html: '<img src="https://example.com/a.png"><script>fetch("https://example.com/")</script>' } }] });
  page.on('request', (r) => asked.push(r.url()));
  const game = tile(page, 'Price game');
  await game.scrollIntoViewIfNeeded();
  await expect(game.locator('iframe')).toHaveCount(0);
  expect(sent('viz.frame')).toHaveLength(0);
  expect(asked).toEqual([]);
  await game.getByRole('button', { name: 'Show interactive view' }).click();
  await expect.poll(() => sent('viz.frame').length).toBe(1);
  expect(asked.filter((url) => url.includes('example.com'))).toEqual([]);
});

test('a visual is kept from a chat, and its board opens beside the chat and then in full', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await boardsApp(page);
  await openVisuals(page);
  const chart = page.locator('.viz-view').first();
  await chart.getByRole('button', { name: 'Keep' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Keep' }).click();
  await chart.getByRole('button', { name: 'Open' }).click();
  const panel = page.locator('.board-panel');
  await expect(panel.getByRole('group', { name: 'Revenue', exact: true })).toBeVisible();
  await expect(panel.getByRole('button', { name: 'Move Revenue' })).toHaveCount(0);
  await expectNoAxeViolations(page, 'the Board tab');
  await panel.getByRole('button', { name: 'Open the board' }).click();
  await expect(page.locator('.board-view').getByRole('heading', { name: 'Shop at a glance' })).toBeVisible();
  // The board has the main surface now, so it is not beside itself as well.
  await expect(page.locator('.work-panel')).toHaveAttribute('data-open', 'false');
});

for (const width of [360, 1280]) {
  test(`every state of a board passes axe at ${String(width)} px and nothing is wider than the window`, async ({ page }) => {
    await page.setViewportSize({ width, height: 800 });
    const { push } = await boardsApp(page);
    await page.goto('/');
    const nav = await openSide(page);
    await nav.getByRole('button', { name: 'Boards', exact: true }).click();
    const look = async (view: string) => {
      await expectNoAxeViolations(page, `${view} at ${String(width)} px`);
      expect.soft(await page.evaluate(() => [...document.querySelectorAll('.content-body')].map((el) => el.scrollWidth - el.clientWidth)), view).toEqual([0]);
    };
    await page.getByRole('button', { name: /^Shop at a glance/ }).waitFor();
    await look('the list');
    await page.getByRole('button', { name: /^Shop at a glance/ }).click();
    await tile(page, 'Sales by month').waitFor();
    await look('a board');
    const more = (name: string) => tile(page, name).getByRole('button', { name: `More for ${name}` });
    if (width > 760) {
      await tile(page, 'To do').getByRole('button', { name: 'Move To do' }).focus();
      await page.keyboard.press('Enter');
      await look('a tile picked up');
      await page.keyboard.press('Escape');
    }
    await tile(page, 'Sales by month').getByRole('button', { name: 'Change' }).click();
    await look('Change');
    await page.keyboard.press('Escape');
    await more('Sales by month').click();
    await page.getByRole('menuitem', { name: 'Refresh' }).click();
    await expect(tile(page, 'Sales by month').getByText('Refreshing')).toBeVisible();
    await push('run', { threadId: THREAD, event: { type: 'approval_request', runId: 'r1', seq: 1, approvalId: 'a1', toolCallId: 'c1', tool: 'boards__draw', summary: 'Update Sales by month', risk: 'low' } });
    await expect(tile(page, 'Sales by month').getByRole('button', { name: 'Waits for your yes' })).toBeVisible();
    await look('a refresh that waits');
    await push('run', { threadId: THREAD, event: { type: 'result', status: 'completed', runId: 'r1', seq: 2 } });
    await expect(page.getByText('The bot finished without new data for Sales by month.')).toBeVisible();
    await look('a refresh with nothing new');
    await more('How an order moves').click();
    await page.getByRole('menuitem', { name: 'Open' }).click();
    await page.getByRole('button', { name: /^Pack, / }).click();
    await look('a diagram at full size');
  });
}
