import { expect, test, type Locator, type Page } from '@playwright/test';
import type { JobView } from '../src/bridge';
import en from '../src/i18n/en.json' with { type: 'json' };
import { SAMPLE_THREADS } from '../src/mockBridge';
import { expectNoAxeViolations } from './axe';
import { atWork, godApp, KEY, openChat, openReport, openSafety } from './godApp';

// God mode with a real keyboard, a real clipboard and real layout, on the renderer build with the
// mock bridge behind it: turned on for a goal, followed, settled in place, and looked back on.

const say = (key: keyof typeof en, values: Record<string, string>) => Object.entries(values).reduce((s, [k, v]) => s.replace(`{${k}}`, v), en[key]);

/** Tab (keyboard only) until the target has focus. */
async function tabTo(page: Page, target: Locator) {
  for (let i = 0; i < 80; i++) {
    await page.keyboard.press('Tab');
    if ((await target.count()) > 0 && (await target.first().evaluate((el) => el === document.activeElement))) return;
  }
  throw new Error('Tab never reached the target');
}
const fits = async (page: Page) => expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);

test('works by keyboard at 360px: one sentence, a server and three days, then the bar and Stop', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 800 });
  const { sent } = await godApp(page);
  await openChat(page);
  await page.getByRole('button', { name: en.chatMore, exact: true }).focus();
  await page.keyboard.press('Enter');
  const open = page.getByRole('menuitem', { name: en.godOpen });
  await open.waitFor();
  while (!(await open.evaluate((el) => el === document.activeElement))) await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');

  const screen = page.getByRole('dialog', { name: en.godTitle });
  await expect(screen).toBeVisible();
  await tabTo(page, screen.getByRole('textbox', { name: en.godGoal }));
  await page.keyboard.type('Put the new site online');
  await tabTo(page, screen.getByRole('radio', { name: en.machineThisPc }));
  await page.keyboard.press('ArrowRight');
  await expect(screen.getByRole('radio', { name: 'Home server' })).toBeChecked();
  await tabTo(page, screen.getByRole('radio', { name: en.godWindow60 }));
  for (let i = 0; i < 3; i++) await page.keyboard.press('ArrowRight');
  await expect(screen.getByRole('radio', { name: en.godWindow4320 })).toBeChecked();
  await fits(page);
  await expectNoAxeViolations(page, 'God mode, turning on, at 360 px');
  await tabTo(page, screen.getByRole('textbox', { name: say('godPhraseLabel', { phrase: en.godPhrase }) }));
  await page.keyboard.type(en.godPhrase);
  await page.keyboard.press('Enter');
  await expect(screen).toHaveCount(0);

  expect(sent('machine.setForThread')).toHaveLength(1);
  expect(sent('godMode.enable')).toMatchObject([{ minutes: 4320 }]);
  expect(sent('job.start')).toMatchObject([{ goal: 'Put the new site online', persist: true, tries: 10 }]);
  const stop = page.getByRole('button', { name: en.godBarStop });
  await expect(page.locator('.god-bar')).toContainText('Home server');
  await fits(page);
  await tabTo(page, stop);
  await page.keyboard.press('Enter');
  await expect(page.locator('.god-bar')).toHaveCount(0);
});

for (const width of [360, 1280]) {
  test(`a step set aside is settled in the report, and a copy goes back, at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 800 });
    const { sent } = await godApp(page, { godSessions: [atWork()] });
    await openChat(page);
    const report = await openReport(page);
    await expect(report).toContainText('Sign in to the hosting account');
    await expectNoAxeViolations(page, `the live report at ${width}px`);
    const waits = report.getByRole('region', { name: en.godPartWaits });
    await waits.getByRole('textbox').fill('Oasis Bakery');
    await waits.getByRole('button', { name: en.godSendAnswer }).press('Enter');
    await expect(waits.getByRole('group')).toHaveCount(1);
    // The step and its buttons are gone, and the keyboard is still in the report.
    await expect(report.getByRole('heading', { name: en.godReportLive })).toBeFocused();
    expect(sent('godMode.answer')).toMatchObject([{ answer: 'text', text: 'Oasis Bakery' }]);

    const copies = report.getByRole('region', { name: en.godPartCopies });
    await copies.getByRole('button').press('Enter');
    await expect(copies.getByRole('button', { name: en.godBackYes })).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(copies.getByRole('status')).toContainText('site/notes.md');
    await fits(page);
  });
}

test('a key in a message is held back, moved to the vault, and the message goes without it', async ({ page }) => {
  const { sent } = await godApp(page);
  await openChat(page);
  const box = page.getByRole('textbox', { name: en.chatPromptLabel });
  await box.fill(`Push the site with ${KEY}`);
  await box.press('Enter');
  await expect(page.getByText(en.godHeldTitle)).toBeVisible();
  await expectNoAxeViolations(page, 'a key held back');
  await page.getByRole('textbox', { name: en.godKeyName }).fill('site-key');
  await page.keyboard.press('Enter');
  await expect(box).toHaveValue(`Push the site with ${say('godKeyInDraft', { name: 'site-key' })}`);
  await box.press('Enter');
  await expect.poll(() => sent('thread.send').length).toBe(2);
  expect(JSON.stringify(sent('thread.send')[1])).not.toContain('ghp_');
});

test('a secret is pasted into the vault with Ctrl+V, and never shown', async ({ page }) => {
  const now = '2026-12-24T08:00:00.000Z';
  const job: JobView = {
    id: 'job-1', threadId: SAMPLE_THREADS[0]?.id ?? '', goal: 'Put the new site online', status: 'blocked', budgetUsd: null,
    block: { kind: 'secret', question: 'The host asks for its key. Add it saved as "host-token".' },
    items: [], spentUsd: 0, spentEstimated: false, usage: { inputTokens: 0, outputTokens: 0, workMs: 0, runs: 0 }, helpers: [], createdAt: now, updatedAt: now,
  };
  const { sent } = await godApp(page, { jobs: [job], godSessions: [atWork()] });
  await openChat(page);
  // A copy as the person makes it, on the page of the service.
  await page.evaluate(() => {
    const from = document.createElement('textarea');
    from.value = 'a secret of the host';
    document.body.append(from);
    from.select();
    document.execCommand('copy');
    from.remove();
  });
  await openReport(page);
  await page.getByRole('button', { name: say('godSecretPasteFor', { name: 'host-token' }) }).press('Enter');
  await page.keyboard.press('Control+V');
  await expect.poll(() => sent('secret.put')).toEqual([{ label: 'host-token', value: 'a secret of the host' }]);
  await expect(page.locator('body')).not.toContainText('a secret of the host');
});

test('Never on the card denies the step, keeps the rule for every bot, and Undo takes it back', async ({ page }) => {
  const { sent } = await godApp(page, { reply: 'approval', alwaysOffer: { kind: 'command', tool: 'Bash', value: 'npm publish' } });
  await openChat(page);
  const box = page.getByRole('textbox', { name: en.chatPromptLabel });
  await box.fill('Publish the package');
  await box.press('Enter');
  // Enter never decides on this card, nor does a key pressed as it appears: Space, until it counts.
  await expect(async () => {
    await page.getByRole('button', { name: en.godNever, exact: true }).press('Space', { timeout: 500 });
    expect(sent('settings.addNeverRule')).toMatchObject([{ botId: '*' }]);
  }).toPass({ timeout: 5000 });
  await expect.poll(() => sent('approval.decide')).toMatchObject([{ decision: 'deny' }]);
  await expect(page.getByText(say('godNeverMadeCommand', { value: 'npm publish' }))).toBeVisible();
  await fits(page);
  await expectNoAxeViolations(page, 'the note after Never');
  await page.getByRole('button', { name: en.godUndo, exact: true }).press('Enter');
  await expect(page.getByText(en.godNeverUndone)).toBeVisible();
  expect(sent('settings.removeAllowRule')).toHaveLength(1);
  await expect(box).toBeFocused();
});

for (const width of [360, 1280]) {
  test(`the rules and the past sessions stand in Settings at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 800 });
    const { mock } = await godApp(page, { allowRules: [{ id: 'a0000000-0000-4000-8000-000000000001', botId: '*', scope: { kind: 'command', tool: 'Bash', value: 'npm publish' }, effect: 'never', createdAt: '2026-12-12T00:00:00.000Z' }] });
    await mock.invoke('secret.put', { label: 'github-token', value: KEY });
    await openSafety(page);
    const never = page.getByRole('region', { name: en.godNeverTitle, exact: true });
    await never.getByRole('listitem').getByRole('button').press('Enter');
    await never.getByRole('button', { name: en.godUndo }).press('Enter');
    await expect(never.getByRole('listitem')).toContainText('npm publish');
    const keys = page.getByRole('region', { name: en.savedKeysTitle });
    await keys.getByRole('button', { name: say('savedKeysDeleteOne', { name: 'github-token' }) }).press('Enter');
    await expect(keys.getByRole('button', { name: en.savedKeysKeep })).toBeFocused();
    await expectNoAxeViolations(page, `deleting a saved key at ${width}px`);
    await keys.getByRole('button', { name: en.savedKeysDelete, exact: true }).press('Enter');
    await expect(keys.getByText(en.savedKeysEmpty)).toBeVisible();
    const past = page.getByRole('region', { name: en.godPastTitle });
    await past.getByRole('button', { name: /Sort the invoices/ }).press('Enter');
    await expect(past.getByRole('region', { name: en.godPartLeft })).toContainText('Send the summary to the accountant');
    await fits(page);
    await expectNoAxeViolations(page, `rules and past sessions at ${width}px`);
  });

  test(`a part of Settings searched for by name stays in view while the others load at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 800 });
    await godApp(page, { allowRules: [{ id: 'a0000000-0000-4000-8000-000000000001', botId: '*', scope: { kind: 'command', tool: 'Bash', value: 'npm publish' }, effect: 'never', createdAt: '2026-12-12T00:00:00.000Z' }] });
    await page.goto('/');
    await page.locator('.title-bar').waitFor();
    await page.keyboard.press('Control+K');
    await page.keyboard.type(en.savedKeysTitle);
    await page.getByRole('option', { name: en.savedKeysTitle, exact: true }).click();
    const title = page.getByRole('heading', { name: en.savedKeysTitle, exact: true });
    await expect(title).toBeFocused();
    await expect(page.getByRole('region', { name: en.godNeverTitle, exact: true }).getByRole('listitem')).toHaveCount(1);
    await expect(page.locator('.group-panel:not([hidden]) .skeleton')).toHaveCount(0);
    await expect(title).toBeInViewport();
  });
}
