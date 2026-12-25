import { expect, test, type Locator, type Page } from '@playwright/test';
import en from '../src/i18n/en.json' with { type: 'json' };
import { SAMPLE_BOTS, SAMPLE_ROOMS, SAMPLE_ROUTINES, SAMPLE_THREADS } from '../src/mockBridge';
import { sampleUsage } from '../src/usage/sampleUsage';
import { expectNoAxeViolations } from './axe';
import { sampleApp } from './sampleApp';
import { openMore, openSide, planLine } from './side';

// Every screen, dialog and editor opens, from the palette and from the sidebar, with its title on
// screen and something under it. A stylesheet that hides what it should show fails here.

const named = (template: string, name: string) => template.replace('{name}', name);
const BOT = SAMPLE_BOTS[0]?.name ?? '';
const ROOM = SAMPLE_ROOMS[0]?.name ?? '';
const ROUTINE = SAMPLE_ROUTINES[0]?.name ?? '';

/** One place: what the palette calls it, what it is titled, and whether it covers the chat or lies over the app. */
interface Place {
  row: string;
  title: string | RegExp;
  over?: true;
}

const PALETTE: readonly Place[] = [
  { row: en.cmdRoutines, title: en.routinesNav },
  { row: en.cmdUsage, title: new RegExp(`^${en.usageTitle}`) },
  { row: en.cmdLogbook, title: en.logTitle },
  { row: en.cmdConnections, title: en.connTitle },
  { row: en.cmdSettings, title: en.settingsTitle },
  { row: en.cmdPipeline, title: en.pipeTitle },
  { row: en.teamTitle, title: en.teamTitle },
  { row: en.boardTitle, title: en.boardTitle },
  { row: en.libraryTitle, title: en.libraryTitle },
  { row: en.cmdMeetings, title: en.meetTitle },
  { row: en.cmdTrophies, title: en.trophiesTitle },
  { row: en.cmdMemory, title: en.memoryTitle, over: true },
  { row: en.cmdSkills, title: en.skillsPopupTitle, over: true },
  { row: en.cmdNewBot, title: en.botEditorNew, over: true },
  { row: named(en.cmdEditBot, BOT), title: named(en.botEditorEdit, BOT), over: true },
  { row: en.cmdNewRoom, title: en.roomEditorNew, over: true },
  { row: named(en.cmdEditRoom, ROOM), title: named(en.roomEditorEdit, ROOM), over: true },
  { row: en.cmdNewRoutine, title: en.routineEditorNew, over: true },
  { row: named(en.cmdEditRoutine, ROUTINE), title: named(en.routineEditorEdit, ROUTINE), over: true },
  { row: en.cmdShortcuts, title: en.shortcutsTitle, over: true },
  // Last: the welcome is left through its own buttons, not Esc.
  { row: en.cmdOnboarding, title: /./, over: true },
];

/** The place on screen: its title can be seen, nothing lies over it, and there is something under it. */
async function expectOpen(page: Page, place: Omit<Place, 'row'>, from: string): Promise<void> {
  const box: Locator = place.over ? page.getByRole('dialog').last() : page.locator('.content-body');
  const heading = box.getByRole('heading', { name: place.title, exact: typeof place.title === 'string' }).first();
  await expect(heading, from).toBeInViewport({ ratio: 1 });
  if (!place.over) await expect(page.locator('.chat-layer'), from).toBeHidden();
  // The entrance ends, then nothing covers the title.
  await expect
    .poll(
      () =>
        heading.evaluate((el) => {
          const words = document.createRange();
          words.selectNodeContents(el);
          const r = words.getBoundingClientRect();
          const top = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
          return top !== null && (el.contains(top) || top.contains(el));
        }),
      { message: `${from}: the title is covered` },
    )
    .toBe(true);
  // The head is as tall as its words: no hole between it and the screen.
  if (!place.over) {
    const hole = await box.locator('.view-head > :first-child').evaluate((el) => {
      const words = document.createRange();
      words.selectNodeContents(el);
      return el.getBoundingClientRect().height - words.getBoundingClientRect().height;
    });
    expect(hole, `${from}: the head`).toBeLessThan(24);
  }
  // Words and controls past the title and the way back.
  const inside = await box.evaluate((el) => ({ words: (el as HTMLElement).innerText.trim().length, tall: el.scrollHeight }));
  expect(inside.words, from).toBeGreaterThan(60);
  expect(inside.tall, from).toBeGreaterThan(200);
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth), from).toBeLessThanOrEqual(0);
}

async function fromPalette(page: Page, row: string): Promise<void> {
  await page.keyboard.press('Control+KeyK');
  await page.getByRole('combobox', { name: en.paletteTitle }).fill(row);
  await page.getByRole('option', { name: row }).first().click();
}

/** Esc leaves every one of them, back to the chat. */
async function leave(page: Page, from: string): Promise<void> {
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog'), `${from}: Esc`).toHaveCount(0);
  await expect(page.locator('.chat-layer'), `${from}: Esc`).toBeVisible();
}

async function start(page: Page, width: number): Promise<void> {
  await sampleApp(page);
  await page.setViewportSize({ width, height: width < 760 ? 844 : 900 });
  await page.goto('/');
  await page.locator('.title-bar').waitFor();
}

for (const width of [1440, 390]) {
  test.describe(`everything opens at ${width} px`, () => {
    test.beforeEach(({ page }) => start(page, width));

    test('from the palette', async ({ page }) => {
      test.setTimeout(120_000);
      for (const place of PALETTE) {
        await fromPalette(page, place.row);
        await expectOpen(page, place, place.row);
        if (width === 1440) await expectNoAxeViolations(page, place.row);
        if (place.row !== en.cmdOnboarding) await leave(page, place.row);
      }
    });

    const SIDE: readonly (Omit<Place, 'row'> & { name: string; open: (page: Page) => Promise<void> })[] = [
      ...[
        [en.routinesNav, en.routinesNav],
        [en.boardTitle, en.boardTitle],
        [en.connTitle, en.connTitle],
        [en.settingsTitle, en.settingsTitle],
      ].map(([name = '', title = '']) => ({ name, title, open: async (page: Page) => (await openSide(page)).getByRole('button', { name, exact: true }).click() })),
      ...[
        [en.teamTitle, en.teamTitle],
        [en.sideLogbook, en.logTitle],
        [en.trophiesTitle, en.trophiesTitle],
      ].map(([name = '', title = '']) => ({ name, title, open: (page: Page) => openMore(page, name) })),
      { name: en.sideMemory, title: en.memoryTitle, over: true, open: (page) => openMore(page, en.sideMemory) },
      { name: en.chatSkills, title: en.skillsPopupTitle, over: true, open: (page) => openMore(page, en.chatSkills) },
      {
        name: 'the plan line',
        title: new RegExp(`^${en.usageTitle}`),
        open: async (page) => {
          await openSide(page);
          await planLine(page).click();
        },
      },
      { name: en.botNew, title: en.botEditorNew, over: true, open: async (page) => (await openSide(page)).getByRole('button', { name: en.botNew, exact: true }).click() },
      { name: en.roomNew, title: en.roomEditorNew, over: true, open: async (page) => (await openSide(page)).getByRole('button', { name: en.roomNew, exact: true }).click() },
      {
        name: `the editor of ${BOT}`,
        title: named(en.botEditorEdit, BOT),
        over: true,
        open: async (page) => {
          const row = (await openSide(page)).locator('.side-row', { hasText: BOT }).first();
          await row.hover();
          await row.getByRole('button', { name: /: edit$/ }).click();
        },
      },
      {
        name: `the editor of ${ROOM}`,
        title: named(en.roomEditorEdit, ROOM),
        over: true,
        open: async (page) => {
          const row = (await openSide(page)).locator('.side-row', { hasText: ROOM }).first();
          await row.hover();
          await row.getByRole('button', { name: /: edit$/ }).click();
        },
      },
    ];
    test('from the sidebar', async ({ page }) => {
      test.setTimeout(120_000);
      for (const place of SIDE) {
        await place.open(page);
        await expectOpen(page, place, place.name);
        await leave(page, place.name);
      }
    });

    test('a routine from its row, and God mode from its chat', async ({ page }) => {
      await (await openSide(page)).getByRole('button', { name: en.routinesNav, exact: true }).click();
      await page.locator('.routine-row').first().click();
      await expectOpen(page, { title: /./, over: true }, 'a routine');
      await page.keyboard.press('Escape');
      await expect(page.getByRole('dialog')).toHaveCount(0);
      await page.keyboard.press('Escape');
      await fromPalette(page, SAMPLE_THREADS[0]?.title ?? '');
      await page.locator('.title-bar').getByRole('button', { name: en.chatMore }).click();
      await page.getByRole('menuitem', { name: en.godOpen }).click();
      await expectOpen(page, { title: en.godTitle, over: true }, 'God mode');
    });
  });
}

// No name hides past an edge: Settings keeps its list beside the group while there is room, then one
// button names the open one; other tabs and the people in Memory take a second row.
for (const [width, height] of [[1000, 800], [390, 844], [360, 640]] as const) {
  test(`every tab of a screen is in view at ${width} px`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    const [bot] = SAMPLE_BOTS;
    if (!bot) throw new Error('no sample bot');
    const names = ['General', 'Researcher', 'Computer operator', 'Translator', 'Writer', 'Accountant', 'Tester', 'Coordinator'];
    await sampleApp(page, { usage: sampleUsage(SAMPLE_THREADS.map((t) => t.id), new Date()), bots: names.map((name, i) => ({ ...bot, id: `00000000-0000-4000-8000-0000000001${String(i).padStart(2, '0')}`, name })) });
    await page.goto('/');
    await page.locator('.title-bar').waitFor();
    const cut = () =>
      page.getByRole('tablist').evaluateAll((lists) =>
        lists
          .filter((l) => l.checkVisibility())
          .flatMap((l) => [...l.querySelectorAll('[role=tab]')])
          .filter((el) => {
            const r = el.getBoundingClientRect();
            const box = (el.parentElement as HTMLElement).getBoundingClientRect();
            return r.left < box.left - 12 || r.right > Math.min(box.right, innerWidth) + 1;
          })
          .map((el) => el.textContent),
      );
    for (const name of [en.cmdConnections, en.cmdUsage, en.cmdTrophies, en.cmdMemory, en.cmdSkills]) {
      await fromPalette(page, name);
      await expect(page.getByRole('tab').first()).toBeAttached();
      // Memory opens on the person, then names the bots once it has read them.
      if (name === en.cmdMemory) await expect(page.getByRole('tab', { name: 'Coordinator' })).toBeAttached();
      expect(await cut(), name).toEqual([]);
      await leave(page, name);
    }
    await fromPalette(page, en.cmdSettings);
    const list = page.getByRole('tablist', { name: en.settingsGroups });
    const menu = page.getByRole('button', { name: new RegExp(`^${en.settingsGroups}`) });
    if (width === 1000) {
      await expect(menu).toBeHidden();
      const [first, panel] = [await list.boundingBox(), await page.getByRole('tabpanel').boundingBox()];
      expect((first?.x ?? 0) + (first?.width ?? 0)).toBeLessThan(panel?.x ?? 0);
    } else {
      await expect(list).toBeHidden();
      await menu.click();
      expect(await cut()).toEqual([]);
      await list.getByRole('tab', { name: en.settingsGroupMachines }).click();
      await expect(list).toBeHidden();
      await expect(menu).toContainText(en.settingsGroupMachines);
    }
  });
}
