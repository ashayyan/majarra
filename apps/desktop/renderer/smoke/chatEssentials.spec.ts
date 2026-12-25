import { expect, test, type Page } from '@playwright/test';
import en from '../src/i18n/en.json' with { type: 'json' };
import { expectNoAxeViolations } from './axe';
import { chatApp, chatName, chatRow, openChat, PLANNED, TALK } from './chatApp';
import { openSide, side } from './side';

// The chat essentials in the built app, at both ends of the widths it works at.

const fill = (template: string, values: Record<string, string>) => Object.entries(values).reduce((words, [name, value]) => words.replace(`{${name}}`, value), template);
const box = (page: Page) => page.getByRole('textbox', { name: en.chatPromptLabel });
const noSideways = async (page: Page) => expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);

async function rowMenu(page: Page, id: string, item: string) {
  await openSide(page);
  await chatRow(page, id).hover();
  await side(page).getByRole('button', { name: fill(en.chatRowMore, { name: chatName(id) }) }).click();
  await page.getByRole('menuitem', { name: item, exact: true }).click();
}

for (const width of [1280, 360]) {
  test.describe(`${width}px`, () => {
    test.use({ viewport: { width, height: 800 } });

    test('code has its colours, a formula loads what draws it on first use, and the page refuses nothing', async ({ page }) => {
      const refused: string[] = [];
      page.on('console', (m) => {
        if (/Content Security Policy/i.test(m.text())) refused.push(m.text());
      });
      const formulas: string[] = [];
      page.on('request', (r) => {
        if (/formula-/.test(r.url())) formulas.push(r.url());
      });
      await chatApp(page);
      await page.goto('/');
      await openSide(page);
      expect(formulas).toEqual([]);
      await chatRow(page, TALK).click();
      await expect(page.locator('.msg-math math')).toHaveCount(3);
      await expect(page.locator('.msg-code [data-code="keyword"]').first()).toHaveText('const');
      expect(formulas.length).toBeGreaterThan(0);
      expect(refused).toEqual([]);
      await noSideways(page);
      await expectNoAxeViolations(page, `a chat with code and formulas, ${width}px`);
    });

    test('a deleted chat comes back with Undo', async ({ page }) => {
      const { sent } = await chatApp(page);
      await openChat(page, TALK);
      await rowMenu(page, TALK, en.chatDelete);
      const dialog = page.getByRole('dialog', { name: fill(en.chatDeleteTitle, { name: chatName(TALK) }) });
      await expect(dialog).toBeVisible();
      await expectNoAxeViolations(page, `the delete dialog, ${width}px`);
      await dialog.getByRole('button', { name: en.chatDeleteYes }).click();
      await expect(chatRow(page, TALK)).toHaveCount(0);
      // The sidebar takes the whole attention where it is a drawer; the notice waits behind it.
      if (width === 360 && (await side(page).isVisible())) await page.keyboard.press('Escape');
      await page.getByRole('button', { name: fill(en.chatGoneUndoOne, { name: chatName(TALK) }) }).click();
      await openSide(page);
      await expect(chatRow(page, TALK).first()).toBeVisible();
      expect(sent('thread.restore')).toEqual([{ threadId: TALK }]);
    });

    test('a word finds its message in another chat', async ({ page }) => {
      await chatApp(page);
      await openChat(page, PLANNED);
      if (width === 1280) await page.keyboard.press('Control+K');
      else await (await openSide(page)).getByRole('button', { name: en.railSearch }).click();
      await page.keyboard.type('hands out a port');
      await page.getByRole('option', { name: /hands out a port/ }).click();
      await expect(page.locator('.chat-title')).toContainText(chatName(TALK));
      await expect(page.getByText('This is the part that hands out a port:')).toBeInViewport();
    });

    test('a plan is read, changed and approved', async ({ page }) => {
      const { sent } = await chatApp(page);
      await openChat(page, PLANNED);
      if (width === 360) await page.getByRole('button', { name: new RegExp(en.chatPlanRead) }).click();
      await expect(page.getByRole('heading', { name: en.chatPlanTitle })).toBeVisible();
      await expectNoAxeViolations(page, `a plan that waits, ${width}px`);
      await page.getByRole('button', { name: en.chatPlanEdit, exact: true }).click();
      await page.getByRole('textbox', { name: en.chatPlanText }).fill('1. Only the home page');
      await page.getByRole('button', { name: en.chatPlanApprove }).click();
      await expect.poll(() => sent('plan.approve').map((p) => p.text)).toEqual(['1. Only the home page']);
    });

    test('a long line that waits is cut short, and can be changed and removed', async ({ page }) => {
      await chatApp(page, { reply: 'manual' });
      await openChat(page, TALK);
      await box(page).fill('Build it');
      await box(page).press('Enter');
      const long = `Then ${'read every page of the report and '.repeat(12)}stop`;
      for (const text of [long, 'x'.repeat(300)]) {
        await box(page).fill(text);
        await box(page).press('Enter');
      }
      const list = page.getByTestId('chat-queue');
      await expect(list.getByRole('listitem')).toHaveCount(2);
      await noSideways(page);
      for (const button of await list.getByRole('button').all()) {
        const at = await button.boundingBox();
        expect(at && at.x >= 0 && at.x + at.width <= width, JSON.stringify(at)).toBe(true);
      }
      await list.getByRole('button', { name: fill(en.chatQueueRemoveOne, { text: long.slice(0, 60) }) }).click();
      await expect(list.getByRole('listitem')).toHaveCount(1);
    });

    test('a question on the side is answered beside the chat, which stays as it is', async ({ page }) => {
      const { sent } = await chatApp(page);
      await openChat(page, TALK);
      await box(page).fill('/side Why the old build?');
      await box(page).press('Enter');
      await expect(page.getByText('Nothing in the chat changed.')).toBeVisible();
      await noSideways(page);
      await expectNoAxeViolations(page, `a side chat, ${width}px`);
      expect(sent('thread.send')).toEqual([]);
    });

    test('the model is picked from a menu that stays in the window, and the row keeps one line', async ({ page }) => {
      const { sent } = await chatApp(page);
      await openChat(page, TALK);
      const row = await page.locator('.chat-actions').boundingBox();
      expect(row && row.height).toBeLessThan(50);
      await page.getByRole('button', { name: new RegExp(`^${en.chatModelLabel}:`) }).click();
      const menu = page.getByRole('menu', { name: en.chatModelLabel });
      const at = await menu.boundingBox();
      expect(at && at.x >= 0 && at.x + at.width <= width && at.y >= 0, JSON.stringify(at)).toBe(true);
      await expectNoAxeViolations(page, `the model menu, ${width}px`);
      await menu.getByRole('menuitemradio', { name: en.chatModelOpus }).click();
      await expect.poll(() => sent('thread.setModel').map((p) => p.model)).toEqual(['opus']);
    });

    test('a command says what it prints, and what waits can be changed', async ({ page }) => {
      const { mock, sent } = await chatApp(page, { reply: 'manual' });
      await openChat(page, TALK);
      await box(page).fill('Run the tests again');
      await box(page).press('Enter');
      await expect.poll(() => sent('thread.send')).toHaveLength(1);
      mock.emit({ threadId: TALK, event: { runId: 'run-1', type: 'tool_call', seq: 0, toolCallId: 'c1', name: 'Bash', input: { command: 'npm run all' } } });
      await page.getByRole('main').getByRole('button', { name: /npm run all/ }).click();
      mock.emitPush('run.toolOutput', { threadId: TALK, runId: 'run-1', toolCallId: 'c1', chunk: Array.from({ length: 60 }, (_, i) => `line ${i + 1}`).join('\n') });
      const prints = page.getByRole('region', { name: en.toolPrints });
      await expect(prints).toContainText('line 60');
      // It stands at its end.
      expect(await prints.evaluate((el) => el.scrollHeight - el.scrollTop - el.clientHeight)).toBeLessThan(8);
      await box(page).fill('And then lint');
      await box(page).press('Enter');
      await page.getByRole('button', { name: fill(en.chatQueueEditOne, { text: 'And then lint' }) }).click();
      await page.getByRole('textbox', { name: en.chatQueueEditLabel }).fill('And then the types');
      await page.getByRole('button', { name: en.chatQueueEditSave, exact: true }).click();
      await expect.poll(() => sent('thread.queue.edit').map((p) => p.text)).toEqual(['And then the types']);
      await expectNoAxeViolations(page, `a chat at work with a message that waits, ${width}px`);
    });

    test('a shortcut is changed in Settings and works at once', async ({ page }) => {
      await chatApp(page);
      await page.goto('/');
      await (await openSide(page)).getByRole('button', { name: en.settingsTitle, exact: true }).click();
      await page.getByRole('button', { name: fill(en.keysChange, { action: en.paletteTitle }) }).click();
      await page.keyboard.press('Control+N');
      await expect(page.getByRole('alert')).toHaveText(fill(en.keysTaken, { keys: 'Ctrl+N', action: en.chatNew }));
      await page.keyboard.press('Control+Shift+P');
      await expectNoAxeViolations(page, `the shortcuts in Settings, ${width}px`);
      await noSideways(page);
      await page.keyboard.press('Control+K');
      await expect(page.getByRole('dialog', { name: en.paletteTitle })).toHaveCount(0);
      await page.keyboard.press('Control+Shift+P');
      await expect(page.getByRole('dialog', { name: en.paletteTitle })).toBeVisible();
    });
  });
}
