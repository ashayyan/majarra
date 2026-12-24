import { expect, test, type Page } from '@playwright/test';
import en from '../src/i18n/en.json' with { type: 'json' };
import { SAMPLE_BOOK } from '../src/mock/sheets';
import { expectNoAxeViolations } from './axe';
import { sheetsApp } from './sheetsApp';
import { openSide } from './side';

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
  await (await openSide(page)).getByRole('button', { name: en.libraryTitle, exact: true }).click();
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

  test('it scrolls without a gap or a stutter, with few rows in the page', async ({ page }) => {
    const seen = await page.evaluate(async () => {
      const grid = document.querySelector('.sg');
      if (!grid) throw new Error('There is no sheet');
      const long: number[] = [];
      const watch = new PerformanceObserver((list) => long.push(...list.getEntries().map((e) => e.duration)));
      watch.observe({ entryTypes: ['longtask'] });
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
      watch.disconnect();
      const steady = frames.slice(1).sort((a, b) => a - b);
      return { most, gap, long, slow: steady[Math.floor(steady.length * 0.95)] ?? 0, went: grid.scrollTop };
    });
    expect(seen.went).toBeGreaterThan(5000);
    expect(seen.most, 'rows in the page').toBeLessThanOrEqual(80);
    expect(seen.gap, 'longest time with a row missing').toBeLessThanOrEqual(100);
    expect(seen.slow, '95 of 100 frames').toBeLessThan(34);
    expect(seen.long.filter((ms) => ms > 50), 'long tasks').toEqual([]);
  });
});
