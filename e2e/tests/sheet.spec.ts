import { expect, test, type Locator, type Page } from '@playwright/test';
import { spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { call } from '../call.js';
import { isE2eBuild, launchApp, removeProfileDir, type LaunchedApp } from '../launch-app.js';
import { openPlace, say, shellReady, STARTER, useWideLayout } from '../team.js';
import { cellsOf, partsOf } from '../xlsx.js';

// Spreadsheets, documents and the library end to end: the real worker, the real files and the real tools of the
// bots. Only the engine is scripted (apps/desktop/main/src/fake-script.ts). What was saved is read
// back with a reader that shares no code with Majarra, and with LibreOffice where it is installed.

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

const FIXTURES = fileURLToPath(new URL('../../packages/core/test/fixtures/sheets/', import.meta.url));
const hasOffice = spawnSync('soffice', ['--version']).status === 0;

/** The first sheet as LibreOffice shows it. */
function officeRows(file: string): string[] {
  const out = mkdtempSync(path.join(os.tmpdir(), 'majarra-office-'));
  try {
    const done = spawnSync('soffice', ['--headless', `-env:UserInstallation=file://${out}/profile`, '--convert-to', 'csv', '--outdir', out, file], { timeout: 60_000 });
    if (done.status !== 0) throw new Error('LibreOffice could not open the file');
    return readFileSync(path.join(out, `${path.parse(file).name}.csv`), 'utf8').split('\n');
  } finally {
    rmSync(out, { recursive: true, force: true });
  }
}

const workspace = (): string => path.join(profileDir, 'workspace');
const cell = (page: Page, row: number, col: number): Locator => page.locator(`[data-row="${String(row)}"] [role="gridcell"][aria-colindex="${String(col + 1)}"]`);
const status = (page: Page): Locator => page.locator('.sv-head').getByRole('status');

async function open(): Promise<Page> {
  launched = await launchApp({ fakeScript: 'tools', profileDir });
  const { page } = launched;
  await useWideLayout(page);
  await shellReady(page);
  return page;
}

test('a real Excel file is opened from its folder, edited and saved; another program reads the change and finds the rest as it was', async () => {
  test.setTimeout(120_000);
  const file = path.join(workspace(), 'costs.xlsx');
  mkdirSync(workspace(), { recursive: true });
  copyFileSync(path.join(FIXTURES, 'openpyxl.xlsx'), file);
  const before = partsOf(file);

  const page = await open();
  await openPlace(page, say('libraryTitle'));
  await page.getByRole('tab', { name: say('libraryFolders') }).click();
  await page.getByRole('treeitem', { name: /costs\.xlsx/ }).click();
  await expect(page.getByRole('heading', { name: 'costs.xlsx' })).toBeVisible();
  await expect(cell(page, 2, 1)).toHaveText('Oak');
  await expect(cell(page, 2, 4)).toContainText('50');

  await cell(page, 2, 2).click();
  await page.keyboard.type('20');
  await page.keyboard.press('Enter');
  // The calculator worked the total out again.
  await expect(cell(page, 2, 4)).toContainText('80');
  await expect(status(page)).toContainText(say('sheetUnsaved'));
  expect(cellsOf(file)['B2']).toBe(12.5);
  await page.keyboard.press('Control+s');
  await expect(status(page)).toContainText(say('sheetSaved'));

  expect(cellsOf(file)).toMatchObject({ A2: 'Oak', B2: 20, C2: 4, D2: 80, A3: 'Pine', B3: 7 });
  const after = partsOf(file);
  const same = ['xl/charts/chart1.xml', 'xl/drawings/drawing1.xml', 'xl/tables/table1.xml', 'xl/styles.xml', 'xl/theme/theme1.xml'];
  for (const part of same) expect(after.get(part)?.equals(before.get(part) ?? Buffer.alloc(0)), part).toBe(true);
  if (hasOffice) expect(officeRows(file)[1]).toMatch(/^Oak,.*20.*,4,.*80/);
});

test('a sort takes the list that was clicked and leaves the other list of the sheet alone, and Undo brings every cell back', async () => {
  test.setTimeout(120_000);
  const file = path.join(workspace(), 'two.xlsx');
  mkdirSync(workspace(), { recursive: true });
  copyFileSync(path.join(FIXTURES, 'two-lists.xlsx'), file);
  const other = { A6: 'Income', B6: 'Amount', A7: 'Salary', B7: 5, A8: 'Rent', B8: 7, A9: 'Total' };
  const page = await open();
  await openPlace(page, say('libraryTitle'));
  await page.getByRole('tab', { name: say('libraryFolders') }).click();
  await page.getByRole('treeitem', { name: /two\.xlsx/ }).click();
  const names = () => Promise.all([1, 2, 3, 4, 5, 6, 7, 8, 9].map((row) => cell(page, row, 1).textContent()));
  const sort = async (row: number, item: Parameters<typeof say>[0]) => {
    await cell(page, row, 2).click({ button: 'right' });
    await page.getByRole('menuitem', { name: say(item), exact: true }).click();
  };
  await expect(cell(page, 2, 1)).toHaveText('Oak');
  const before = await names();

  await sort(3, 'sheetSortLow');
  const said = page.getByRole('status').filter({ hasText: say('sheetSorted', { from: '2', to: '4' }) });
  await expect(said).toBeVisible();
  await expect.poll(names).toEqual(['Item', 'Ash', 'Elm', 'Oak', '', 'Income', 'Salary', 'Rent', 'Total']);
  await page.screenshot({ path: test.info().outputPath('sorted.png') });
  await page.getByRole('button', { name: say('sheetUndoOne') }).click();
  await expect.poll(names).toEqual(before);
  await expect(said).toBeHidden();

  // The second list, with its headings and its total where they were.
  await sort(3, 'sheetSortLow');
  await sort(8, 'sheetSortHigh');
  await expect(page.getByText(say('sheetSorted', { from: '7', to: '8' }))).toBeVisible();
  await page.keyboard.press('Control+s');
  await expect(status(page)).toContainText(say('sheetSaved'));
  expect(cellsOf(file)).toMatchObject({ A1: 'Item', B1: 'Price', A2: 'Ash', B2: 10, A3: 'Elm', B3: 20, A4: 'Oak', B4: 30, ...other, A7: 'Rent', B7: 7, A8: 'Salary', B8: 5, B9: 12 });
  expect(cellsOf(file)).not.toHaveProperty('A5');
  if (hasOffice) expect(officeRows(file).slice(0, 9)).toEqual(['Item,Price', 'Ash,10', 'Elm,20', 'Oak,30', ',', 'Income,Amount', 'Rent,7', 'Salary,5', 'Total,12']);
});

test('a bot changes a sheet of the chat folder while the person has it open; the file holds both, and the library lists the sheet and the board', async () => {
  test.setTimeout(120_000);
  const file = path.join(workspace(), 'budget.xlsx');
  const page = await open();
  const { bots } = await call<{ bots: { id: string; name: string }[] }>(page, 'bot.list', {});
  const { id: threadId } = await call<{ id: string }>(page, 'thread.create', { title: 'The budget', botId: bots.find((b) => b.name === STARTER.general)?.id });
  const useTools = (...lines: [string, unknown][]) =>
    call(page, 'thread.send', { threadId, text: ['Use your tools:', ...lines.map(([name, args]) => `${name} ${JSON.stringify(args)}`)].join('\n') });

  await useTools(
    ['sheets__write', { path: 'budget.xlsx', sheets: [{ name: 'Budget', header: ['Item', 'Cost'], rows: [['Rent', 600], ['Ads', 100], ['All', { f: 'SUM(B2:B3)' }]] }] }],
    ['boards__draw', { board: 'Money', tile: 'Plan', content: { kind: 'note', text: 'Spend less.' } }],
  );
  await openPlace(page, say('libraryTitle'));
  const row = page.getByRole('button', { name: /^budget\.xlsx/ });
  await expect(row).toBeVisible();
  await expect(page.getByRole('button', { name: /^Money/ })).toBeVisible();

  await row.click();
  await expect(cell(page, 4, 2)).toHaveText('700');
  await cell(page, 2, 2).click();
  await page.keyboard.type('650');
  await page.keyboard.press('Enter');
  await expect(cell(page, 4, 2)).toHaveText('750');

  // The person has not saved yet: the bot's change goes into the file and onto the screen, and theirs stays.
  await useTools(['sheets__edit', { path: 'budget.xlsx', ops: [{ op: 'set', sheet: 'Budget', cells: [{ at: 'B3', v: 40 }] }] }]);
  await expect(cell(page, 3, 2)).toHaveText(`40, ${say('sheetMarkBot')}`);
  await expect(cell(page, 2, 2)).toHaveText('650');
  await expect(cell(page, 4, 2)).toHaveText('690');
  await expect(page.getByText(say('sheetBotCell', { bot: STARTER.general }))).toBeVisible();
  expect(cellsOf(file)).toMatchObject({ B2: 600, B3: 40, B4: 640 });

  await page.keyboard.press('Control+s');
  await expect(status(page)).toContainText(say('sheetSaved'));
  expect(cellsOf(file)).toMatchObject({ A2: 'Rent', B2: 650, A3: 'Ads', B3: 40, B4: 690 });
  if (hasOffice) expect(officeRows(file).slice(0, 4)).toEqual(['Item,Cost', 'Rent,650', 'Ads,40', 'All,690']);
});

test("a bot's PDF holds the picture from the chat folder, and the library lists it", async () => {
  mkdirSync(workspace(), { recursive: true });
  const picture = fileURLToPath(new URL('../../apps/desktop/main/build/icon.png', import.meta.url));
  copyFileSync(picture, path.join(workspace(), 'mark.png'));
  const page = await open();
  const { id: threadId } = await call<{ id: string }>(page, 'thread.create', { title: 'The report' });
  const words = { path: 'report.pdf', title: 'Report', blocks: [{ kind: 'paragraph', text: 'Our mark:' }, { kind: 'image', path: 'mark.png', alt: 'The mark' }] };
  await call(page, 'thread.send', { threadId, text: `Use your tools:\ndocuments__write ${JSON.stringify(words)}` });
  const file = path.join(workspace(), 'report.pdf');
  await expect.poll(() => existsSync(file)).toBe(true);
  // As wide as the picture itself, so it is not the mark a browser draws for one it did not load.
  const widths = [...readFileSync(file, 'latin1').matchAll(/<<(?:(?!>>)[\s\S])*\/Subtype\s*\/Image(?:(?!>>)[\s\S])*>>/g)].map((m) => Number(/\/Width (\d+)/.exec(m[0])?.[1]));
  expect(widths).toContain(readFileSync(picture).readUInt32BE(16));
  await openPlace(page, say('libraryTitle'));
  await expect(page.getByRole('button', { name: /^(?:Report|report\.pdf)/ })).toBeVisible();
});
