import { expect, test, type Page } from '@playwright/test';
import en from '../src/i18n/en.json' with { type: 'json' };
import { SAMPLE_THREADS } from '../src/mockBridge';
import { boardsApp, openVisuals } from './boardsApp';
import { chatApp, chatName, openChat, PLANNED, TALK } from './chatApp';
import { openSide, side } from './side';

// Small things that only show in place: what stands beside a notice, one ground under a row, a line cut well.

const fill = (template: string, values: Record<string, string>) => Object.entries(values).reduce((words, [name, value]) => words.replace(`{${name}}`, value), template);
const boxOf = async (page: Page, selector: string) => {
  const b = await page.locator(selector).first().boundingBox();
  if (!b) throw new Error(`${selector} is not on screen`);
  return b;
};
const rowOf = (page: Page, title: string) => side(page).locator('.thread-pick', { hasText: title });
const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const MANY = [...SAMPLE_THREADS, ...Array.from({ length: 8 }, (_, i) => ({ ...(SAMPLE_THREADS[1] as (typeof SAMPLE_THREADS)[number]), id: id(900 + i), title: `Plan week ${String(i + 1)}` }))];

test('an archive notice is one line, and three Recent rows and more stay in sight over it', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await chatApp(page, { threads: MANY });
  await openChat(page, PLANNED);
  await rowOf(page, chatName(TALK)).hover();
  await side(page).getByRole('button', { name: fill(en.chatRowMore, { name: chatName(TALK) }) }).click();
  await page.getByRole('menuitem', { name: en.chatArchive, exact: true }).click();
  const notice = page.getByRole('region', { name: en.chatGoneLabel });
  await expect(notice).toContainText(`Archived “${chatName(TALK)}”`);
  expect((await notice.boundingBox())?.height).toBeLessThanOrEqual(56);
  const list = await boxOf(page, '.side-scroll');
  const rows = await page.locator('.side .thread-pick').evaluateAll((all, end) => all.filter((r) => r.getBoundingClientRect().bottom <= end).length, list.y + list.height);
  expect(rows).toBeGreaterThanOrEqual(3);
  await notice.getByRole('button', { name: en.chatGoneDismiss }).click();
  await expect(notice).toHaveCount(0);
});

test('at 360 px no button of an archive notice lies over another, with more notices behind it', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 740 });
  await chatApp(page);
  await openChat(page, PLANNED);
  await openSide(page);
  await rowOf(page, chatName(TALK)).hover();
  await side(page).getByRole('button', { name: fill(en.chatRowMore, { name: chatName(TALK) }) }).click();
  await page.getByRole('menuitem', { name: en.chatArchive, exact: true }).click();
  await page.keyboard.press('Escape');
  await expect(page.locator('.notice-more')).toBeVisible();
  const buttons = await page.locator('.app-notices button').evaluateAll((all) => all.map((b) => b.getBoundingClientRect()).sort((a, b) => a.left - b.left).map((r) => [r.left, r.right]));
  expect(buttons).toHaveLength(3);
  for (const [i, [left = 0]] of buttons.entries()) if (i > 0) expect(left).toBeGreaterThanOrEqual(buttons[i - 1]?.[1] ?? 0);
});

test('a row in the list has one ground under its name and its buttons, pointed at, chosen, and with its menu open', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await chatApp(page, { threads: MANY });
  await openChat(page, TALK);
  const grounds = (title: string) =>
    rowOf(page, title).evaluate((row) => {
      const acts = row.closest('.side-row')?.querySelector('.side-acts');
      return [row, acts as Element].map((e) => getComputedStyle(e).backgroundColor);
    });
  for (const chat of [chatName(TALK), 'Plan week 1']) {
    await rowOf(page, chat).hover();
    await expect.poll(async () => new Set(await grounds(chat)).size, chat).toBe(1);
    expect((await grounds(chat))[0]).not.toBe('rgba(0, 0, 0, 0)');
    await side(page).getByRole('button', { name: fill(en.chatRowMore, { name: chat }) }).click();
    await page.getByRole('menuitem', { name: en.chatArchive, exact: true }).hover();
    await expect.poll(async () => new Set(await grounds(chat)).size, `${chat}, menu open`).toBe(1);
    expect((await grounds(chat))[0]).not.toBe('rgba(0, 0, 0, 0)');
    await page.keyboard.press('Escape');
  }
});

for (const command of ['dir', 'npm install --save-dev typescript']) {
  test(`at 360 px a step shows what it runs, or enough of it: ${command}`, async ({ page }) => {
    await page.setViewportSize({ width: 360, height: 740 });
    const { push } = await chatApp(page);
    await openChat(page, TALK);
    const say = (seq: number, event: object) => push('onRunEvent', { threadId: TALK, event: { runId: id(77), seq, ...event } });
    await say(0, { type: 'text_delta', text: 'I need to run a command.' });
    await say(1, { type: 'tool_call', toolCallId: 'c1', name: 'Bash', input: { command } });
    await say(2, { type: 'approval_request', approvalId: id(78), toolCallId: 'c1', tool: 'Bash', summary: command, risk: 'high' });
    const target = page.locator('.tool-target', { hasText: command }).first();
    await expect(target).toBeVisible();
    const size = await target.evaluate((e) => ({ seen: e.clientWidth, whole: e.scrollWidth, letter: parseFloat(getComputedStyle(e).fontSize) * 0.6 }));
    if (command.length <= 10) expect(size.seen).toBeGreaterThanOrEqual(size.whole);
    else expect(size.seen).toBeGreaterThanOrEqual(size.letter * 8);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
  });
}

for (const width of [1280, 360]) {
  test(`${width}px: the zoom of a diagram stands under its boxes`, async ({ page }) => {
    await page.setViewportSize({ width, height: 800 });
    await boardsApp(page);
    await openVisuals(page);
    const zoom = page.locator('.dg-zooms').first();
    await zoom.scrollIntoViewIfNeeded();
    const top = (await zoom.boundingBox())?.y ?? 0;
    const boxes = await page.locator('.dg').first().locator('.dg-box').evaluateAll((all) => all.map((b) => b.getBoundingClientRect().bottom));
    expect(boxes.length).toBeGreaterThan(0);
    expect(Math.max(...boxes)).toBeLessThanOrEqual(top);
  });
}
