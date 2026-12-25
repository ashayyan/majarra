import { expect, test, type Page } from '@playwright/test';
import { sampleTrophyState } from '../src/trophies/sample';
import { expectNoAxeViolations } from './axe';

// Trophies, a document of the library and meetings against the real renderer build, with the preload stubbed at the
// window.majarra boundary (as palette.spec.ts does). Each opens from the command palette.

const at = '2026-12-20T09:00:00.000Z';
const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const BOTS = ['Writer', 'Researcher', 'A bot with quite a long name'].map((name, i) => ({ id: id(i + 1), name, avatar: ['sky', 'oasis', 'rose'][i] }));
const DOCUMENT = { id: id(20), name: 'Quarterly report with a rather long file name.docx', format: 'docx', title: 'Quarterly report', at, kept: false };
const WORDS = {
  title: 'Quarterly report',
  blocks: [
    { kind: 'heading', text: 'Summary', level: 1 },
    ...Array.from({ length: 12 }, () => ({ kind: 'paragraph', text: 'Revenue grew on the quarter before, mostly from the north region. '.repeat(4).trim() })),
    { kind: 'bullets', items: ['North', 'South'] },
  ],
};
const SERIES = {
  series: 'Weekly marketing',
  decisions: [{ id: id(31), text: 'Launch on 24 January', decidedOn: '2026-12-08', replaced: 'Launch on 10 January' }],
  openActions: [{ id: id(32), text: 'Draft the plan', owner: 'Sam', due: '2026-12-05', setOn: '2026-12-01' }],
  meetings: [{ id: id(33), title: 'Weekly sync', heldOn: '2026-12-08', decisions: 1, actions: 1 }],
};
const SUMMARY = { id: id(33), series: 'Weekly marketing', title: 'Weekly sync', heldOn: '2026-12-08', summary: 'Planned the launch.\nAgreed on the budget.' };

async function stubPreload(page: Page): Promise<void> {
  const answers: Record<string, unknown> = {
    'engine.detect': { state: 'ready', version: '2.1.0' },
    'thread.list': [],
    'bot.list': {
      bots: BOTS.map((b) => ({
        ...b,
        rolePrompt: '',
        description: '',
        engine: 'claude',
        model: null,
        approvalLevel: 'ask_always',
        budgetDaily: null,
        tone: null,
        createdAt: at,
        updatedAt: at,
      })),
    },
    'trophies.get': sampleTrophyState(BOTS.map((b) => b.id)),
    'trophies.seen': { seen: true },
    'library.list': { items: [{ id: DOCUMENT.id, kind: 'document', title: DOCUMENT.title, name: DOCUMENT.name, source: 'file', botId: id(1), threadId: null, bytes: 42_000, at, kept: false, missing: false, words: true }], more: false },
    'folder.roots': { roots: [] },
    'documents.get': { document: DOCUMENT, words: WORDS },
    'meetings.series': { series: [{ series: SERIES.series, meetings: 1, lastHeld: '2026-12-08' }] },
    'meetings.get': SERIES,
    'meetings.summary': SUMMARY,
  };
  await page.addInitScript((replies) => {
    const api = {
      channels: [...Object.keys(replies), 'thread.create', 'thread.get', 'thread.send', 'thread.stop', 'trophies.equip', 'documents.keep', 'documents.discard', 'meetings.forget', 'meetings.forgetSeries'],
      invoke: async (channel: string) =>
        channel in replies ? { ok: true, data: replies[channel] } : { ok: false, error: { code: 'NOT_IMPLEMENTED', message: 'stub' } },
      onRunEvent: () => () => undefined,
    };
    Object.defineProperty(window, 'majarra', { value: api });
  }, answers);
}

const overflow = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
const active = (page: Page) => page.evaluate(() => document.activeElement?.textContent?.trim() ?? '');

async function open(page: Page, name: string): Promise<void> {
  await page.goto('/');
  await expect(page.locator('.title-bar')).toBeVisible();
  await page.keyboard.press('Control+k');
  await page.keyboard.type(name);
  await page.keyboard.press('Enter');
  await expect(page.locator('main .view h2')).toBeFocused();
}

/** Tab until something says `words`, so the way there is what a keyboard finds. */
async function tabTo(page: Page, words: RegExp, most = 25): Promise<void> {
  for (let i = 0; i < most; i++) {
    await page.keyboard.press('Tab');
    if (words.test(await active(page))) return;
  }
  throw new Error(`Tab never reached ${String(words)}`);
}

test.beforeEach(async ({ page }) => {
  await stubPreload(page);
  await page.setViewportSize({ width: 1280, height: 800 });
});

test('the chat is out of the way while one of them is open', async ({ page }) => {
  for (const name of ['Trophies and season', 'Library', 'Meetings']) {
    await open(page, name);
    await expect(page.getByRole('textbox', { name: 'Your message' })).toBeHidden();
  }
});

test('trophies by keyboard: a planet opens its moons, the arrows change tabs, a reward is worn from its row', async ({ page }) => {
  await open(page, 'Trophies and season');
  await tabTo(page, /^Routines/);
  await page.keyboard.press('Enter');
  await expect(page.getByRole('region', { name: 'Routines' }).getByRole('listitem')).toHaveCount(4);
  await page.getByRole('tab', { name: 'Trophies' }).focus();
  await page.keyboard.press('ArrowRight');
  await expect(page.getByRole('region', { name: 'Rewards' }).getByRole('listitem')).toHaveCount(10);
  await tabTo(page, /^Researcher$/);
  await page.keyboard.press('Enter');
  await expect(page.getByText("Couldn't change that. Try again.")).toBeVisible();
});

test('a new moon is said in the notices, over no control', async ({ page }) => {
  await page.goto('/');
  const notice = page.locator('.trophy-unlock');
  await expect(notice.getByRole('status')).toContainText('You earned a moon: First skill kept');
  const box = await notice.boundingBox();
  if (!box) throw new Error('no notice on screen');
  // In the tray, between the sidebar's list and its places, and over none of them or of the page.
  const others = await page.locator('main, .side-scroll, .side-foot').evaluateAll((els) => els.map((e) => e.getBoundingClientRect()).filter((r) => r.height > 0).map((r) => ({ top: r.top, bottom: r.bottom, left: r.left, right: r.right })));
  expect(others).toHaveLength(3);
  for (const r of others) expect(r.bottom <= box.y + 0.5 || r.top >= box.y + box.height - 0.5 || r.right <= box.x + 0.5 || r.left >= box.x + box.width - 0.5).toBe(true);
  await notice.getByRole('button', { name: 'Close' }).click();
  await expect(notice).toHaveCount(0);
});

test('a long document by keyboard: Keep stays in view, and no part it covers holds the focus', async ({ page }) => {
  await open(page, 'Library');
  await tabTo(page, /^Quarterly report/);
  await page.keyboard.press('Enter');
  await expect(page.getByRole('heading', { level: 2, name: DOCUMENT.name })).toBeFocused();
  await expect(page.getByRole('button', { name: 'Keep' })).toBeInViewport();
  for (let i = 0; i < 17; i++) {
    await page.keyboard.press('Tab');
    const hidden = await page.evaluate(() => {
      const el = document.activeElement;
      const foot = document.querySelector('.documents-foot');
      if (!el || !foot || foot.contains(el) || !el.closest('.documents-page')) return false;
      return el.getBoundingClientRect().top >= foot.getBoundingClientRect().top;
    });
    expect(hidden).toBe(false);
  }
  await page.keyboard.press('Escape');
  // Back on the row it was opened from.
  await expect(page.getByRole('button', { name: /^Quarterly report/ })).toBeFocused();
});

test('meetings by keyboard: down to a summary and back up a level at a time', async ({ page }) => {
  await open(page, 'Meetings');
  await tabTo(page, /^Weekly marketing/);
  await page.keyboard.press('Enter');
  await expect(page.getByRole('heading', { level: 2, name: 'Weekly marketing' })).toBeFocused();
  await tabTo(page, /^Weekly sync/);
  await page.keyboard.press('Enter');
  await expect(page.getByText('Planned the launch.')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('heading', { level: 2, name: 'Weekly marketing' })).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('heading', { level: 2, name: 'Meetings' })).toBeFocused();
});

// 640 px is 1280 at 200 percent zoom; 360 is the narrowest window we draw for.
for (const width of [640, 360]) {
  test(`${width} px: nothing widens the page, and axe finds nothing`, async ({ page }) => {
    await page.setViewportSize({ width, height: 740 });
    await open(page, 'Trophies and season');
    for (const tab of ['Trophies', 'Season']) {
      await page.getByRole('tab', { name: tab }).click();
      expect(await overflow(page), tab).toBeLessThanOrEqual(0);
      await expectNoAxeViolations(page, tab);
    }
    await open(page, 'Library');
    await expect(page.getByRole('button', { name: /^Quarterly report/ })).toBeVisible();
    expect(await overflow(page), 'library').toBeLessThanOrEqual(0);
    await expectNoAxeViolations(page, 'library');
    await page.getByRole('button', { name: /^Quarterly report/ }).click();
    await expect(page.getByRole('button', { name: 'Keep' })).toBeVisible();
    expect(await overflow(page), 'one document').toBeLessThanOrEqual(0);
    await expectNoAxeViolations(page, 'one document');
    await open(page, 'Meetings');
    await page.getByRole('button', { name: /^Weekly marketing/ }).click();
    await expect(page.getByRole('button', { name: /^Weekly sync/ })).toBeVisible();
    expect(await overflow(page), 'one series').toBeLessThanOrEqual(0);
    await expectNoAxeViolations(page, 'one series');
  });
}

test('reduced motion: a new moon stands still', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/');
  const notice = page.locator('.trophy-unlock');
  await expect(notice).toBeVisible();
  expect(await notice.evaluate((el) => el.getAnimations({ subtree: true }).length)).toBe(0);
});
