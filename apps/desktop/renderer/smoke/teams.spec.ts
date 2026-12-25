import { expect, test, type Locator, type Page } from '@playwright/test';
import en from '../src/i18n/en.json' with { type: 'json' };
import { expectNoAxeViolations } from './axe';
import { teamsApp } from './teamsApp';

// Model teams with a real pointer, a real keyboard and real layout, on the renderer build with the
// mock bridge behind it; and pipelines, the older page beside them.

const say = (key: keyof typeof en, values: Record<string, string>) => Object.entries(values).reduce((s, [k, v]) => s.replace(`{${k}}`, v), en[key]);

async function palette(page: Page, query: string) {
  await expect(page.locator('.title-bar')).toBeVisible();
  await page.keyboard.press('Control+KeyK');
  await page.getByRole('combobox', { name: 'Commands' }).fill(query);
  await page.keyboard.press('Enter');
}

/** Tab (keyboard only) until the target has focus; fails after 60 presses. */
async function tabTo(page: Page, target: Locator) {
  for (let i = 0; i < 60; i++) {
    await page.keyboard.press('Tab');
    if ((await target.count()) > 0 && (await target.evaluate((el) => el === document.activeElement))) return;
  }
  throw new Error('Tab never reached the target');
}

const tile = (page: Page, name: string) => page.locator('.team-tile', { has: page.locator('.team-tile-name', { hasText: new RegExp(`^${name}$`) }) });
const steps = (page: Page) => page.locator('[data-step]').evaluateAll((all) => all.map((step) => [...step.querySelectorAll('.team-tile-name')].map((n) => n.textContent)));
const box = async (of: Locator) => {
  const at = await of.boundingBox();
  if (!at) throw new Error('It is not on screen');
  return at;
};
async function openPreset(page: Page) {
  await page.goto('/');
  await palette(page, en.teamTitle);
  await page.getByRole('button', { name: en.teamPresetBuild }).click();
}

test('keyboard only: a role on a key shows its cost before the run, then the team starts', async ({ page }) => {
  const { mock, sent } = await teamsApp(page, { apiClipboard: 'k'.repeat(24) });
  await mock.invoke('apiProviders.pasteKey', { id: 'openai' });
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('/');
  await palette(page, en.teamTitle);
  await expect(page.getByRole('heading', { name: en.teamTitle, exact: true })).toBeFocused();
  // Only one page is open: the chat waits underneath, out of sight.
  await expect(page.locator('.content > .chat')).toBeHidden();
  await tabTo(page, page.getByRole('button', { name: en.teamPresetBuild }));
  await page.keyboard.press('Enter');
  await tabTo(page, page.getByRole('button', { name: new RegExp(`^${say('teamPickFor', { role: 'Reviewer' })}`) }));
  await page.keyboard.press('Enter');
  const engines = page.getByRole('dialog', { name: say('teamPickFor', { role: 'Reviewer' }) });
  await tabTo(page, engines.getByRole('radio', { checked: true }).first());
  while (!(await engines.getByRole('radio', { name: 'OpenAI API' }).isChecked())) await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Escape');
  await expect(page.locator('.team-total-figure')).toContainText('$0.05 to $0.18, about 8 minutes');
  await tabTo(page, page.getByRole('textbox', { name: en.teamGoal }));
  await page.keyboard.type('Write the release notes.');
  await tabTo(page, page.getByRole('button', { name: en.teamRun, exact: true }));
  await page.keyboard.press('Enter');
  await expect.poll(() => sent('team.run')).toHaveLength(1);
  expect(sent('team.save')).toMatchObject([{ name: en.teamPresetBuild, roles: [{ kind: 'planner' }, { kind: 'builder' }, { kind: 'reviewer', engine: 'openai', capUsd: null }] }]);
});

test('a role is dragged between two steps, onto a step, and back with Escape', async ({ page }) => {
  await teamsApp(page);
  await page.setViewportSize({ width: 1280, height: 800 });
  await openPreset(page);
  const reviewer = tile(page, 'Reviewer').locator('.team-tile-open');
  const from = await box(reviewer);
  const builder = await box(page.locator('[data-step="2"]'));
  await page.mouse.move(from.x + 40, from.y + 20);
  await page.mouse.down();
  await page.mouse.move(from.x + 40, builder.y + builder.height / 2, { steps: 8 });
  await expect(page.locator('[data-step="2"]')).toHaveAttribute('data-drop', 'beside');
  await expect(tile(page, 'Reviewer')).toHaveAttribute('data-held', '');
  await page.mouse.up();
  expect(await steps(page)).toEqual([['Planner'], ['Builder', 'Reviewer']]);
  // Letting go is not a press: the role's own page stays closed.
  await expect(page.getByRole('dialog')).toHaveCount(0);

  const planner = await box(page.locator('[data-step="1"]'));
  const again = await box(reviewer);
  await page.mouse.move(again.x + 40, again.y + 20);
  await page.mouse.down();
  await page.mouse.move(planner.x + 60, planner.y + 4, { steps: 8 });
  await expect(page.locator('[data-step="1"]')).toHaveAttribute('data-drop', 'before');
  await page.keyboard.press('Escape');
  await page.mouse.up();
  expect(await steps(page)).toEqual([['Planner'], ['Builder', 'Reviewer']]);
  // Escape ended the drag, not the page.
  await expect(page.getByRole('textbox', { name: en.teamName })).toBeVisible();

  await page.mouse.move(again.x + 40, again.y + 20);
  await page.mouse.down();
  await page.mouse.move(planner.x + 60, planner.y + 4, { steps: 8 });
  await page.mouse.up();
  expect(await steps(page)).toEqual([['Reviewer'], ['Planner'], ['Builder']]);
  await page.keyboard.press('Control+z');
  await page.keyboard.press('Control+z');
  expect(await steps(page)).toEqual([['Planner'], ['Builder'], ['Reviewer']]);
  // A press still opens it.
  await reviewer.click();
  await expect(page.getByRole('dialog', { name: 'Reviewer' })).toBeVisible();
});

test('360px: every page of a team fits, a finger scrolls by the words, and nothing breaks an accessibility rule', async ({ page }) => {
  await teamsApp(page);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.setViewportSize({ width: 360, height: 800 });
  await page.goto('/');
  await palette(page, en.teamTitle);
  const fits = async (title: string) => {
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(360);
    expect(await page.locator('.view').evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(0);
    await expectNoAxeViolations(page, title);
  };
  await expect(page.getByRole('button', { name: 'Build and check', exact: true })).toBeVisible();
  await fits('the list');
  await page.getByRole('button', { name: 'Build and check', exact: true }).click();
  await fits('a team');
  // The words leave the finger to the page; the planet is what it drags by.
  expect(await tile(page, 'Planner').locator('.team-tile-open').evaluate((el) => getComputedStyle(el).touchAction)).toBe('auto');
  expect(await tile(page, 'Planner').locator('.team-tile-planet').evaluate((el) => getComputedStyle(el).touchAction)).toBe('none');
  await page.getByRole('button', { name: new RegExp(`^${say('teamPickFor', { role: 'Planner' })}`) }).click();
  await fits('what a role runs on');
  await page.keyboard.press('Escape');
  await tile(page, 'Reviewer').locator('.team-tile-open').click();
  await fits('a role');
});

test(`${en.pipeTitle}: 360px, reduced motion, nothing cut off, no accessibility violations`, async ({ page }) => {
  await teamsApp(page);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.setViewportSize({ width: 360, height: 800 });
  await page.goto('/');
  await palette(page, en.cmdPipeline);
  await expect(page.getByRole('heading', { name: en.pipeTitle })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(360);
  await expectNoAxeViolations(page, en.pipeTitle);
});
