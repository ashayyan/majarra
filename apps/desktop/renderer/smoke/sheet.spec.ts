import { expect, test, type Browser, type Page } from '@playwright/test';
import en from '../src/i18n/en.json' with { type: 'json' };
import { SAMPLE_BOTS } from '../src/mockBridge';
import { SAMPLE_BOOK } from '../src/mock/sheets';
import { expectNoAxeViolations } from './axe';
import { sheetsApp } from './sheetsApp';
import { openPlace } from './side';

// The library and its sheets with a real pointer, real layout and a real clock: what a unit test cannot show.

const cell = (page: Page, row: number, col: number) => page.locator(`[data-row="${String(row)}"] [role="gridcell"][aria-colindex="${String(col + 1)}"]`);
const header = (page: Page, col: number) => page.locator(`[role="columnheader"][data-col="${String(col)}"]`);
const rowHeader = (page: Page, row: number) => page.locator(`[data-row="${String(row)}"] [role="rowheader"]`);
const box = async (of: ReturnType<Page['locator']>) => {
  const b = await of.boundingBox();
  if (!b) throw new Error('It is not on screen');
  return { ...b, midX: b.x + b.width / 2, midY: b.y + b.height / 2 };
};
async function drag(page: Page, from: { x: number; y: number }, to: { x: number; y: number }, letGo = true) {
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move((from.x + to.x) / 2, (from.y + to.y) / 2, { steps: 5 });
  await page.mouse.move(to.x, to.y, { steps: 5 });
  if (letGo) await page.mouse.up();
}
const ops = (sent: Record<string, unknown>[]) => sent.flatMap((p) => p.ops as Record<string, unknown>[]);

async function openLibrary(page: Page) {
  await page.goto('/');
  await openPlace(page, en.libraryTitle);
  await expect(page.getByRole('button', { name: /^Budget\.xlsx/ })).toBeVisible();
}
async function openBudget(page: Page) {
  const app = await sheetsApp(page);
  await openLibrary(page);
  await page.getByRole('button', { name: /^Budget\.xlsx/ }).click();
  await expect(cell(page, 2, 1)).toHaveText('Rent');
  return app;
}

test.beforeEach(({ page }) => page.setViewportSize({ width: 1280, height: 800 }));

test('the corner fills down a formula, and undo takes it back', async ({ page }) => {
  const { sent } = await openBudget(page);
  await cell(page, 2, 2).click();
  const corner = await box(page.locator('[data-fill]'));
  const last = await box(cell(page, 8, 2));
  await drag(page, { x: corner.midX, y: corner.midY }, { x: last.midX, y: last.midY }, false);
  await expect(page.locator('.sg-ghost')).toBeVisible();
  expect(sent('sheets.edit')).toHaveLength(0);
  await page.mouse.up();
  await expect(cell(page, 8, 2)).not.toHaveText('');
  expect(ops(sent('sheets.edit'))).toEqual([expect.objectContaining({ op: 'fill', sheet: 'December' })]);
  await page.keyboard.press('Control+z');
  await expect(cell(page, 8, 2)).toHaveText('');
  await expect(cell(page, 3, 2)).toHaveText('600');
});

test('what is typed stays on its own cell while a bot puts a row above it', async ({ page }) => {
  const { mock, sent } = await openBudget(page);
  await cell(page, 4, 3).click();
  await expect(cell(page, 4, 1)).toHaveText('Ads');
  await page.keyboard.type('1999');
  await mock.invoke('sheets.edit', { token: SAMPLE_BOOK.token, base: 1_000, by: SAMPLE_BOTS[0]?.id, ops: [{ op: 'insert', sheet: 'December', axis: 'row', at: 2, count: 1 }] } as never);
  await expect(cell(page, 5, 1)).toHaveText('Ads');
  await expect(page.getByRole('textbox', { name: 'C5' })).toBeFocused();
  await page.keyboard.press('Enter');
  expect(ops(sent('sheets.edit'))).toEqual([{ op: 'set', sheet: 'December', cells: [{ at: 'C5', v: 1999 }] }]);
  await expect(cell(page, 5, 3)).toHaveText('1,999');
  await expect(cell(page, 4, 3)).toHaveText('745');
});

test('cells are cut and pasted from the menu, with a line round them until they land', async ({ page }) => {
  const { sent } = await openBudget(page);
  const pick = async (row: number, col: number, item: string) => {
    await cell(page, row, col).click({ button: 'right' });
    await page.getByRole('menuitem', { name: new RegExp(`^${item} `) }).click();
  };
  await pick(5, 3, en.sheetCut);
  const line = await box(page.locator('.sg-cut'));
  const from = await box(cell(page, 5, 3));
  expect([Math.round(line.x), Math.round(line.y), Math.round(line.width)]).toEqual([Math.round(from.x), Math.round(from.y), Math.round(from.width)]);
  await pick(9, 3, en.sheetPaste);
  await expect(cell(page, 9, 3)).toHaveText('6,065');
  await expect(cell(page, 5, 3)).toHaveText('');
  await expect(page.locator('.sg-cut')).toHaveCount(0);
  expect(sent('sheets.edit')).toHaveLength(1);
});

test('Find goes to what is far below, and comes back to the sheet', async ({ page }) => {
  const { mock } = await openBudget(page);
  await mock.invoke('sheets.edit', { token: SAMPLE_BOOK.token, base: 1_000, ops: [{ op: 'set', sheet: 'December', cells: [{ at: 'B900', v: 'Lighthouse' }] }] });
  await page.keyboard.press('Control+f');
  await page.getByRole('searchbox', { name: en.sheetFind }).fill('lighthouse');
  await expect(page.getByText('1 of 1', { exact: true })).toBeVisible();
  await expect(cell(page, 900, 2)).toBeInViewport();
  await expectNoAxeViolations(page, 'Find in a sheet');
  await page.keyboard.press('Escape');
  await expect(page.getByRole('grid')).toBeFocused();
});

test('the tab of the sheet on screen is always in sight, and more sheets are a press away', async ({ page }) => {
  const { mock } = await openBudget(page);
  const names = Array.from({ length: 14 }, (_, i) => `Shop number ${String(i + 1)}`);
  await mock.invoke('sheets.edit', { token: SAMPLE_BOOK.token, base: 1_000, ops: names.map((name) => ({ op: 'addSheet' as const, name })) });
  const tab = (name: string) => page.getByRole('tab', { name, exact: true });
  await expect(tab('Shop number 14')).toBeAttached();
  await expect(tab('Shop number 14')).not.toBeInViewport();
  await page.getByRole('button', { name: en.sheetTabsAfter, exact: true }).click();
  await expect(tab('December')).not.toBeInViewport();
  await tab('Shop number 7').click();
  await page.keyboard.press('End');
  await expect(tab('Shop number 14')).toBeInViewport({ ratio: 1 });
  await expect(page.getByRole('button', { name: en.sheetTabsAfter, exact: true })).toHaveAttribute('aria-disabled', 'true');
  await page.keyboard.press('Home');
  await expect(tab('December')).toBeInViewport({ ratio: 1 });
  await page.setViewportSize({ width: 360, height: 800 });
  const buttons = page.locator('.sv-foot > *');
  await expect.poll(async () => new Set(await buttons.evaluateAll((all) => all.map((el) => Math.round(el.getBoundingClientRect().top + el.getBoundingClientRect().height / 2)))).size).toBe(1);
});

test('a chosen column is moved by its header, and a row by its number', async ({ page }) => {
  const { sent } = await openBudget(page);
  await header(page, 3).click();
  const from = await box(header(page, 3));
  const to = await box(header(page, 2));
  await drag(page, { x: from.midX, y: from.midY }, { x: to.x + 12, y: to.midY }, false);
  await expect(page.locator('.sg-drop')).toBeVisible();
  await page.mouse.up();
  await expect(cell(page, 1, 2)).toHaveText('Spent');
  await expect(cell(page, 1, 3)).toHaveText('Planned');

  await rowHeader(page, 4).click();
  const ads = await box(rowHeader(page, 4));
  const rent = await box(rowHeader(page, 2));
  await drag(page, { x: ads.midX, y: ads.midY }, { x: rent.midX, y: rent.y + 6 });
  await expect(cell(page, 2, 1)).toHaveText('Ads');
  await expect(cell(page, 3, 1)).toHaveText('Rent');
  expect(ops(sent('sheets.edit')).map((o) => o.op)).toEqual(['move', 'move']);
  await page.keyboard.press('Control+z');
  await page.keyboard.press('Control+z');
  await expect(cell(page, 1, 2)).toHaveText('Planned');
  await expect(cell(page, 2, 1)).toHaveText('Rent');
});

test('a column is resized by its edge, and Escape gives its width back', async ({ page }) => {
  const { sent } = await openBudget(page);
  const before = await box(header(page, 1));
  const grip = await box(header(page, 1).locator('[data-grip]'));
  const [from, to] = [{ x: grip.midX, y: grip.midY }, { x: grip.midX + 80, y: grip.midY }];
  await drag(page, from, to, false);
  await expect.poll(async () => Math.round((await box(header(page, 1))).width)).toBe(Math.round(before.width + 80));
  await page.keyboard.press('Escape');
  await page.mouse.up();
  await expect.poll(async () => (await box(header(page, 1))).width).toBe(before.width);
  expect(sent('sheets.edit')).toHaveLength(0);
  await drag(page, from, to);
  await expect.poll(() => ops(sent('sheets.edit')).length).toBe(1);
  expect(Math.round((await box(header(page, 1))).width)).toBe(Math.round(before.width + 80));
});

test('a range is chosen by dragging, and a formula takes the cells that are pressed', async ({ page }) => {
  const { sent } = await openBudget(page);
  const [a, b] = [await box(cell(page, 2, 2)), await box(cell(page, 4, 3))];
  await drag(page, { x: a.midX, y: a.midY }, { x: b.midX, y: b.midY });
  await expect(page.locator('.sv-foot')).toContainText('Count 6');
  await cell(page, 7, 2).dblclick();
  await page.keyboard.type('=SUM(');
  const [c, d] = [await box(cell(page, 2, 2)), await box(cell(page, 4, 2))];
  await drag(page, { x: c.midX, y: c.midY }, { x: d.midX, y: d.midY });
  await page.keyboard.type(')');
  await page.keyboard.press('Enter');
  await expect(cell(page, 7, 2)).toHaveText(/^6,?100$/);
  expect(JSON.stringify(ops(sent('sheets.edit')))).toContain('SUM(B2:B4)');
});

test("a bot's change lands while the sheet is open, and the place in it stays", async ({ page }) => {
  const { mock } = await openBudget(page);
  await cell(page, 3, 3).click();
  await mock.invoke('sheets.edit', { token: SAMPLE_BOOK.token, base: 3, ops: [{ op: 'set', sheet: 'December', cells: [{ at: 'C2', v: 4100 }] }] });
  await expect(cell(page, 2, 3)).toHaveText(/^4,?100$/);
  await expect(cell(page, 3, 3)).toHaveAttribute('data-active', 'true');
});

test('it is worked by keys alone, from the library and back', async ({ page }) => {
  await sheetsApp(page);
  await openLibrary(page);
  await page.getByRole('button', { name: /^Budget\.xlsx/ }).focus();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('grid')).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('ArrowRight');
  await page.keyboard.type('4500');
  await page.keyboard.press('Enter');
  await expect(cell(page, 2, 2)).toHaveText(/^4,?500$/);
  await expect(cell(page, 3, 2)).toHaveAttribute('data-active', 'true');
  await page.keyboard.press('Control+s');
  await expect(page.getByText(`${en.sheetKindXlsx}, ${en.sheetSaved}`)).toBeVisible();
});

for (const width of [1280, 360]) {
  test(`${String(width)}px: nothing hides, nothing scrolls sideways, and axe finds nothing`, async ({ page }) => {
    await page.setViewportSize({ width, height: 800 });
    await sheetsApp(page);
    await openLibrary(page);
    const sideways = () => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    const look = async (what: string) => {
      expect(await sideways(), what).toBeLessThanOrEqual(0);
      await expectNoAxeViolations(page, `${what} at ${String(width)}`);
    };
    await look('library');
    await page.getByRole('tab', { name: en.libraryFolders }).click();
    await expect(page.getByRole('treeitem', { name: /^Budget\.xlsx/ })).toBeVisible();
    await look('folders');
    await page.getByRole('tab', { name: en.libraryMade }).click();
    await page.getByRole('button', { name: /^Launch plan\.docx/ }).click();
    await expect(page.getByRole('group', { name: `${en.docTable} 4` })).toBeVisible();
    await look('document');
    await page.keyboard.press('Escape');
    await page.getByRole('button', { name: /^Budget\.xlsx/ }).click();
    await expect(cell(page, 2, 1)).toHaveText('Rent');
    await look('sheet');
    await cell(page, 3, 1).click({ button: 'right' });
    await look('sheet with its menu');
  });
}

for (const width of [1280, 360]) {
  test(`${String(width)}px: a formula without a result says why under the sheet, and the sheet keeps its place`, async ({ page }) => {
    await page.setViewportSize({ width, height: 800 });
    const strange = { t: '#NAME?', k: 'e', f: 'SUMM(B2:B4)', x: { word: 'SUMM', kind: 'function', like: 'SUM' } };
    await sheetsApp(page, (channel) => (channel === 'sheets.rows' ? { rev: SAMPLE_BOOK.rev, total: 2, rows: [{ n: 1, cells: [{ t: '7', k: 'n' }, strange] }] } : undefined));
    await openLibrary(page);
    await page.getByRole('button', { name: /^Budget\.xlsx/ }).click();
    await expect(cell(page, 1, 1)).toHaveText('7');
    const before = await box(cell(page, 1, 1));
    await cell(page, 1, 2).click();
    const why = page.getByText('Majarra does not know the function SUMM. Did you mean SUM?', { exact: true }).last();
    await expect(why).toBeInViewport({ ratio: 1 });
    expect(await why.evaluate((e) => e.scrollWidth - e.clientWidth)).toBeLessThanOrEqual(0);
    expect(await box(cell(page, 1, 1))).toEqual(before);
    await expectNoAxeViolations(page, `a formula without a result at ${String(width)}`);
  });
}

/**
 * How long the window worked at each step, in ms of processor time: by the clock a step also takes
 * longer while the machine gives its time to something else, and that says nothing about the sheet.
 */
async function windowTasks(browser: Browser): Promise<number[]> {
  const { traceEvents: events } = JSON.parse((await browser.stopTracing()).toString()) as { traceEvents: { name: string; pid: number; tid: number; tdur?: number; args?: { name?: string } }[] };
  const windows = new Set(events.filter((e) => e.name === 'thread_name' && e.args?.name === 'CrRendererMain').map((e) => `${String(e.pid)}:${String(e.tid)}`));
  return events.flatMap((e) => (e.name.endsWith('RunTask') && e.tdur !== undefined && windows.has(`${String(e.pid)}:${String(e.tid)}`) ? [e.tdur / 1000] : []));
}

test.describe('50,000 rows', () => {
  const ROWS = 50_000;
  test.beforeEach(async ({ page }) => {
    await sheetsApp(page);
    // Answered in the window, 5 ms late, so the clock measures the sheet and not the way to this test.
    await page.addInitScript(
      ([sample, rows]) => {
        const book = { ...sample, name: 'Orders.xlsx', tabs: [{ name: 'Orders', rows, cols: 20, frozenRows: 1, frozenCols: 1, widths: {}, hiddenRows: 0, merges: [], lock: null }] };
        const { majarra } = window as unknown as { majarra: { invoke: (channel: string, p: Record<string, number>) => Promise<unknown> } };
        const others = majarra.invoke;
        const late = (data: unknown) => new Promise((done) => setTimeout(() => done({ ok: true, data }), 5));
        majarra.invoke = (channel, p) => {
          if (channel === 'fileView.open') return late({ ok: true, file: { token: book.token, name: book.name, format: 'sheet', bytes: 0, text: '', canSave: true, savesAs: false, book } });
          if (channel !== 'sheets.rows') return others(channel, p);
          const { from = 1, count = 0, col = 1, cols = 0 } = p;
          return late({
            rev: book.rev,
            total: rows,
            rows: Array.from({ length: Math.min(count, rows - from + 1) }, (_, r) => ({ n: from + r, cells: Array.from({ length: cols }, (_, c) => ({ t: `${String(from + r)}.${String(col + c)}`, k: 'n' })) })),
          });
        };
      },
      [SAMPLE_BOOK, ROWS] as const,
    );
    await openLibrary(page);
    await page.getByRole('button', { name: /^Budget\.xlsx/ }).click();
    await expect(cell(page, 2, 1)).toHaveText('2.1');
  });

  test('Ctrl+End reaches the last row and Ctrl+Home the first', async ({ page }) => {
    await page.keyboard.press('Control+End');
    await expect(cell(page, ROWS, 20)).toHaveText('50000.20');
    await expect(cell(page, ROWS, 20)).toBeInViewport();
    await expect(cell(page, ROWS, 20)).toHaveAttribute('data-active', 'true');
    await page.keyboard.press('Control+Home');
    await expect(cell(page, 2, 2)).toBeInViewport();
    await expect(cell(page, 2, 2)).toHaveAttribute('data-active', 'true');
  });

  test('it scrolls without a gap or a stutter, with few rows in the page', async ({ page, browser }) => {
    await browser.startTracing(page, { categories: ['toplevel'] });
    const seen = await page.evaluate(async () => {
      const grid = document.querySelector('.sg');
      if (!grid) throw new Error('There is no sheet');
      const frames: number[] = [];
      let [most, gap, since] = [0, 0, 0];
      const start = performance.now();
      let last = start;
      await new Promise<void>((done) => {
        const step = (now: number) => {
          frames.push(now - last);
          last = now;
          most = Math.max(most, document.querySelectorAll('.sg [data-row]').length);
          // The rows in view whose cells have not come yet, and for how long there were any.
          const { top, bottom } = grid.getBoundingClientRect();
          const waits = [...document.querySelectorAll('.sg [data-wait]')].some((r) => r.getBoundingClientRect().bottom > top && r.getBoundingClientRect().top < bottom);
          since = waits ? since || now : 0;
          gap = Math.max(gap, since ? now - since : 0);
          grid.scrollTop += 60;
          if (now - start < 3000) requestAnimationFrame(step);
          else done();
        };
        requestAnimationFrame(step);
      });
      const steady = frames.slice(1).sort((a, b) => a - b);
      return { most, gap, slow: steady[Math.floor(steady.length * 0.95)] ?? 0, went: grid.scrollTop };
    });
    const tasks = await windowTasks(browser);
    expect(seen.went).toBeGreaterThan(5000);
    expect(seen.most, 'rows in the page').toBeLessThanOrEqual(80);
    expect(seen.gap, 'longest time with a row missing').toBeLessThanOrEqual(100);
    expect(seen.slow, '95 of 100 frames').toBeLessThan(34);
    expect(tasks.length, 'steps of the window').toBeGreaterThan(100);
    expect(tasks.filter((ms) => ms > 50), 'long tasks').toEqual([]);
  });
});
