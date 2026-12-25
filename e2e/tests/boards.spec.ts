import { expect, test, type Locator, type Page } from '@playwright/test';
import { mkdtempSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { call } from '../call.js';
import { isE2eBuild, launchApp, removeProfileDir, type LaunchedApp } from '../launch-app.js';
import { openPlace, say, shellReady, useWideLayout } from '../team.js';

// Boards end to end: a reply's chart and flowchart are kept, arranged and changed, and are the same
// after a restart; then a bot's own tools fill a board. Only the engine is scripted
// (apps/desktop/main/src/fake-script.ts).

let launched: LaunchedApp | undefined;
let profileDir = '';

test.beforeEach(() => {
  test.skip(!isE2eBuild(), 'dist/main.cjs is a shipped build; rebuild with MAJARRA_E2E_BUILD=1');
  profileDir = mkdtempSync(path.join(os.tmpdir(), 'majarra-e2e-'));
});

test.afterEach(async () => {
  await launched?.close();
  launched = undefined;
  if (profileDir !== '') removeProfileDir(profileDir);
});

interface Tile {
  id: string;
  name: string;
  place: { x: number; y: number; w: number; h: number };
  view: { as?: string; at?: Record<string, { x: number; y: number }> };
  changedBy: string;
  content: { kind: string; rows?: unknown[][]; nodes?: { id: string; label: string }[]; links?: { from: string; to: string }[] };
}
interface Board {
  id: string;
  name: string;
  tiles: Tile[];
}

const BOARD = 'My shop';
const DIAGRAM = say('boardKindDiagram');

async function open(fakeScript: string): Promise<Page> {
  launched = await launchApp({ fakeScript, profileDir });
  const { page } = launched;
  await useWideLayout(page);
  await shellReady(page);
  return page;
}

async function stored(page: Page): Promise<Board> {
  const { boards } = await call<{ boards: { id: string; name: string }[] }>(page, 'board.list', {});
  const found = await call<Board | null>(page, 'board.get', { boardId: boards.find((b) => b.name === BOARD)?.id });
  if (!found) throw new Error('No board');
  return found;
}
const tileOf = async (page: Page, name: string): Promise<Tile> => {
  const found = (await stored(page)).tiles.find((t) => t.name === name);
  if (!found) throw new Error(`No tile ${name}`);
  return found;
};

const tile = (page: Page, name: string): Locator => page.getByRole('group', { name, exact: true });
const middle = async (of: Locator) => {
  const box = await of.boundingBox();
  if (!box) throw new Error('It is not on screen');
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
};
async function drag(page: Page, from: { x: number; y: number }, by: { x: number; y: number }): Promise<void> {
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(from.x + by.x / 2, from.y + by.y / 2, { steps: 4 });
  await page.mouse.move(from.x + by.x, from.y + by.y, { steps: 6 });
  await page.mouse.up();
}

/** Asks in a new chat and waits for the reply's two visuals. */
async function askForVisuals(page: Page): Promise<Locator> {
  await page.keyboard.type('How is the shop?');
  await page.keyboard.press('Enter');
  const visuals = page.locator('.viz-view');
  await expect(visuals).toHaveCount(2);
  return visuals;
}

async function openBoard(page: Page): Promise<void> {
  await openPlace(page, say('boardTitle'));
  await page.getByRole('button', { name: new RegExp(`^${BOARD}`) }).click();
  await expect(tile(page, 'Sales')).toBeVisible();
  await expect(tile(page, DIAGRAM).locator('.dg-box')).toHaveCount(3);
}

/** Everything the person arranged. */
const arranged = ({ tiles }: Board) => tiles.map(({ name, place, view, content }) => ({ name, place, view, links: content.links }));

test('a chart and a flowchart are kept, moved, resized, linked and changed, and a restart changes nothing', async () => {
  let page = await open('visuals');
  await page.getByRole('textbox').first().click();
  const visuals = await askForVisuals(page);
  const keep = page.getByRole('dialog', { name: say('boardKeepTitle') });
  await visuals.nth(0).getByRole('button', { name: say('boardKeep'), exact: true }).click();
  await keep.getByRole('textbox', { name: say('boardName') }).fill(BOARD);
  await keep.getByRole('button', { name: say('boardKeep'), exact: true }).click();
  await expect(visuals.nth(0).getByText(say('boardKept', { tile: 'Sales', board: BOARD }))).toBeVisible();
  await visuals.nth(1).getByRole('button', { name: say('boardKeep'), exact: true }).click();
  await expect(keep.getByRole('combobox', { name: say('boardKeepTo') })).toHaveText(new RegExp(BOARD));
  await keep.getByRole('button', { name: say('boardKeep'), exact: true }).click();
  await expect(visuals.nth(1).getByText(say('boardKept', { tile: DIAGRAM, board: BOARD }))).toBeVisible();

  await openBoard(page);
  const sales = tile(page, 'Sales');
  const start = (await tileOf(page, 'Sales')).place;
  await drag(page, await middle(sales.getByRole('heading')), { x: 484, y: 0 });
  await expect.poll(async () => (await tileOf(page, 'Sales')).place.x).toBeGreaterThan(start.x);
  await sales.hover();
  await drag(page, await middle(sales.locator('.tile-corner')), { x: -161, y: 80 });
  await expect.poll(async () => (await tileOf(page, 'Sales')).place.w).toBeLessThan(start.w);
  expect((await tileOf(page, 'Sales')).place.h).toBeGreaterThan(start.h);

  await sales.getByRole('button', { name: say('vizChange') }).click();
  await page.getByRole('radio', { name: say('vizAsLine') }).check({ force: true });
  await expect.poll(async () => (await tileOf(page, 'Sales')).view.as).toBe('line');
  await page.keyboard.press('Escape');

  const order = tile(page, DIAGRAM);
  await order.scrollIntoViewIfNeeded();
  const pack = order.getByRole('button', { name: /^Pack, / });
  await drag(page, await middle(pack), { x: 60, y: 10 });
  await expect.poll(async () => Object.keys((await tileOf(page, DIAGRAM)).view.at ?? {})).not.toEqual([]);
  // Chosen by the drag, so the dots to draw a link from are there.
  const dots = order.locator('.dg-dot');
  await expect(dots).toHaveCount(4);
  const from = await middle(dots.nth(0));
  const to = await middle(order.getByRole('button', { name: /^Order, / }));
  await drag(page, from, { x: to.x - from.x, y: to.y - from.y });
  await expect.poll(async () => (await tileOf(page, DIAGRAM)).content.links).toContainEqual(expect.objectContaining({ from: 'B', to: 'A' }));

  const before = arranged(await stored(page));
  await launched?.close();
  page = await open('visuals');
  expect(arranged(await stored(page))).toEqual(before);
  await openBoard(page);
  const { x, y, w, h } = (await tileOf(page, 'Sales')).place;
  await expect(tile(page, 'Sales')).toHaveAttribute('data-place', [x, y, w, h].join(','));
  await expect(tile(page, DIAGRAM).locator('.dg-link')).toHaveCount(3);
});

/** Moves the focus with Tab until this has it. */
async function tabTo(page: Page, target: Locator, back = false): Promise<void> {
  for (let i = 0; i < 150; i++) {
    if (await target.evaluate((el) => el === document.activeElement).catch(() => false)) return;
    await page.keyboard.press(back ? 'Shift+Tab' : 'Tab');
  }
  throw new Error('Tab never got there');
}

test('all of it works with the keyboard only', async () => {
  const page = await open('visuals');
  await tabTo(page, page.locator('textarea').first());
  const visuals = await askForVisuals(page);
  const keep = page.getByRole('dialog', { name: say('boardKeepTitle') });
  await tabTo(page, visuals.nth(0).getByRole('button', { name: say('boardKeep'), exact: true }), true);
  await page.keyboard.press('Enter');
  await tabTo(page, keep.getByRole('textbox', { name: say('boardName') }), true);
  await page.keyboard.type(BOARD);
  await page.keyboard.press('Enter');
  await expect(visuals.nth(0).getByText(say('boardKept', { tile: 'Sales', board: BOARD }))).toBeVisible();
  await tabTo(page, visuals.nth(1).getByRole('button', { name: say('boardKeep'), exact: true }));
  await page.keyboard.press('Enter');
  await expect(keep.getByRole('button', { name: say('boardKeep'), exact: true })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(visuals.nth(1).getByText(say('boardKept', { tile: DIAGRAM, board: BOARD }))).toBeVisible();

  await tabTo(page, page.locator('.side-more'));
  await page.keyboard.press('Enter');
  await expect(page.getByRole('menuitem', { name: say('routinesNav') })).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await expect(page.getByRole('menuitem', { name: say('boardTitle') })).toBeFocused();
  await page.keyboard.press('Enter');
  await tabTo(page, page.getByRole('button', { name: new RegExp(`^${BOARD}`) }));
  await page.keyboard.press('Enter');
  const start = (await tileOf(page, 'Sales')).place;
  await tabTo(page, page.getByRole('button', { name: say('boardMove', { name: 'Sales' }) }));
  await page.keyboard.press('Enter');
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('Shift+ArrowDown');
  await page.keyboard.press('Enter');
  await expect.poll(async () => (await tileOf(page, 'Sales')).place).toMatchObject({ x: start.x + 1, h: start.h + 1 });

  await tabTo(page, tile(page, 'Sales').getByRole('button', { name: say('vizChange') }));
  await page.keyboard.press('Enter');
  await tabTo(page, page.getByRole('radio', { name: say('vizAsBar') }));
  await page.keyboard.press('ArrowRight');
  await expect.poll(async () => (await tileOf(page, 'Sales')).view.as).toBe('area');
  await page.keyboard.press('Escape');

  const order = tile(page, DIAGRAM);
  await tabTo(page, order.locator('.dg-box[tabindex="0"]'));
  await page.keyboard.press('ArrowDown');
  await expect(order.getByRole('button', { name: /^Pack, / })).toBeFocused();
  await page.keyboard.press('Alt+ArrowRight');
  await expect.poll(async () => Object.keys((await tileOf(page, DIAGRAM)).view.at ?? {})).not.toEqual([]);
  await page.keyboard.press('c');
  await page.keyboard.press('ArrowUp');
  await page.keyboard.press('Enter');
  await expect.poll(async () => (await tileOf(page, DIAGRAM)).content.links).toContainEqual(expect.objectContaining({ from: 'B', to: 'A' }));
});

test('a bot fills a board with its own tools, the person drags a tile, and the bot brings it up to date where it is', async () => {
  const page = await open('tools');
  const { id: threadId } = await call<{ id: string }>(page, 'thread.create', { title: 'The shop' });
  const draw = (rows: unknown[]) =>
    `Use your tools:\nboards__draw ${JSON.stringify({ board: BOARD, tile: 'Sales', content: { kind: 'data', columns: ['Month', 'Sales'], rows }, chart: { as: 'bar', x: 'Month', y: ['Sales'] } })}`;
  await call(page, 'thread.send', {
    threadId,
    text: `${draw([['Jan', 3], ['Feb', 5]])}\nboards__draw ${JSON.stringify({ board: BOARD, tile: DIAGRAM, content: { kind: 'diagram', nodes: [{ id: 'a', label: 'Order' }, { id: 'b', label: 'Pack' }, { id: 'c', label: 'Send' }], links: [{ from: 'a', to: 'b' }, { from: 'b', to: 'c' }] } })}`,
  });
  await expect.poll(async () => (await call<{ boards: unknown[] }>(page, 'board.list', {})).boards.length).toBe(1);
  await expect.poll(async () => (await stored(page)).tiles.length).toBe(2);
  await openBoard(page);
  const start = (await tileOf(page, 'Sales')).place;
  await drag(page, await middle(tile(page, 'Sales').getByRole('heading')), { x: 484, y: 0 });
  await expect.poll(async () => (await tileOf(page, 'Sales')).place.x).toBeGreaterThan(start.x);
  const { place } = await tileOf(page, 'Sales');

  // The board is on screen while the bot changes it.
  await call(page, 'thread.send', { threadId, text: draw([['Jan', 3], ['Feb', 5], ['Mar', 21]]) });
  await expect(tile(page, 'Sales').locator('.viz-svg')).toContainText('Mar');
  expect(await tileOf(page, 'Sales')).toMatchObject({ place, changedBy: 'bot', content: { rows: [['Jan', 3], ['Feb', 5], ['Mar', 21]] } });

  // The library finds the board as well.
  const { items } = await call<{ items: { source: string; title: string }[] }>(page, 'library.list', {});
  expect(items).toContainEqual(expect.objectContaining({ source: 'board', title: BOARD }));
});
