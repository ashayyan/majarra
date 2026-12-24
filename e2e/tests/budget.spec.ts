import { expect, test, type Page } from '@playwright/test';
import { isE2eBuild, launchApp, type LaunchedApp } from '../launch-app.js';
import { chat, useWideLayout, COSTED_TURN_USD, mention, rail, readRuns, runLine, say, speakers, STARTER } from '../team.js';

// P2-Q1, AC16 (P2-B5): a bot's daily budget, set by the person in the bot editor, stops that bot
// and says so; another bot still works. Money caps apply to pay-as-you-go API
// runs only (owner, 2026-12-19: a subscription spends plan limits, not money), so the capped bot is
// moved to the Anthropic API engine first. Real main process, orchestrator,
// ledger and SQLite store; only the engine is scripted (MAJARRA_FAKE_SCRIPT=costed, every turn
// costs COSTED_TURN_USD = $0.02). With a $0.03 cap: turn 1 ($0.02) fits, turn 2 crosses the cap
// and is stopped mid-run, turn 3 is refused before it starts.

const CAP = '0.03';
const CAP_SHOWN = '$0.03';

let launched: LaunchedApp | undefined;

test.beforeEach(() => {
  test.skip(!isE2eBuild(), 'dist/main.cjs is a shipped build; rebuild with MAJARRA_E2E_BUILD=1');
});

test.afterEach(async () => {
  await launched?.close();
  launched = undefined;
});

/** Open the bot editor from the bot's rail row, put it on a pay-as-you-go API engine and give it a daily cap of CAP dollars. */
async function setDailyBudget(page: Page, name: string): Promise<void> {
  const bots = rail(page, 'botsNav');
  await bots.getByRole('button', { name: new RegExp(`^${name}, `) }).click();
  const editor = page.getByRole('dialog', { name: say('botEditorEdit', { name }) });
  // A money cap only governs API-key runs; a subscription CLI is judged by its plan limits instead.
  // No key is saved here, so the engine waits under More engines.
  await editor.getByText(say('botEngineMore'), { exact: true }).click();
  await editor.getByRole('radio', { name: 'Anthropic API', exact: true }).check();
  // The cap stands with the engine it is for, and only for one that runs on a key.
  const budget = editor.getByRole('group', { name: say('botBudgetLabel') });
  await expect(budget.getByRole('radio', { name: say('botBudgetNoCap') })).toBeChecked();
  await budget.getByRole('radio', { name: say('botBudgetCap') }).check();
  const amount = editor.getByRole('textbox', { name: say('botBudgetAmount') });
  await expect(amount).toBeFocused();
  await amount.fill(CAP);
  await editor.getByRole('button', { name: say('botSave') }).click();
  await expect(editor).toHaveCount(0);
  await expect(bots.getByRole('status')).toHaveText(say('botSaved', { name }));
}

const composerOf = (page: Page, role: 'textbox' | 'combobox') =>
  chat(page).getByRole(role, { name: say('chatPromptLabel'), exact: true });
const notice = (page: Page) => chat(page).locator('.suhail-note[data-tone="notice"]');

async function newBotChat(page: Page, name: string): Promise<void> {
  await rail(page, 'botsNav')
    .getByRole('button', { name: say('botChatWith', { name }), exact: true })
    .click();
  await expect(composerOf(page, 'textbox')).toBeFocused();
}

async function send(page: Page, text: string): Promise<void> {
  await composerOf(page, 'textbox').fill(text);
  await page.keyboard.press('Enter');
}

test('AC16: a bot at its daily budget is stopped, then refused; another bot still answers', async () => {
  launched = await launchApp({ fakeScript: 'costed' });
  await useWideLayout(launched.page);
  const { page } = launched;
  await setDailyBudget(page, STARTER.general);

  await newBotChat(page, STARTER.general);
  // Turn 1: $0.02 of $0.03, a normal reply.
  await send(page, 'one');
  await expect(runLine(page)).toHaveText(say('chatReplyDone'));
  await expect(notice(page)).toHaveCount(0);

  // Turn 2 crosses the cap: stopped mid-run, the reply so far kept, Suhail says why calmly.
  await send(page, 'two');
  await expect(runLine(page)).toHaveText(say('chatBudgetStopped'));
  await expect(notice(page)).toHaveText(say('budgetReachedDuring', { cap: CAP_SHOWN }));
  await expect(notice(page)).toHaveAttribute('role', 'status');
  await expect(page.getByRole('alert')).toHaveCount(0);

  // Turn 3 is refused before it runs; the words stay in the box.
  await send(page, 'three');
  await expect(notice(page)).toHaveText(say('budgetReachedBefore', { cap: CAP_SHOWN }));
  await expect(composerOf(page, 'textbox')).toHaveValue('three');

  // Another bot has no cap and still answers.
  await newBotChat(page, STARTER.researcher);
  await send(page, 'four');
  await expect(runLine(page)).toHaveText(say('chatReplyDone'));
  await expect(notice(page)).toHaveCount(0);

  const runs = await readRuns(launched);
  expect(runs.map((r) => [r.botName, r.status, r.stoppedBy])).toEqual([
    [STARTER.general, 'done', null],
    [STARTER.general, 'cancelled', 'budget'],
    [STARTER.researcher, 'done', null],
  ]);
  expect(runs.map((r) => r.costUsd)).toEqual([COSTED_TURN_USD, COSTED_TURN_USD, COSTED_TURN_USD]);
});

test('AC16 in a room: the member over its budget stops, the others still answer, and only it is refused', async () => {
  launched = await launchApp({ fakeScript: 'costed' });
  await useWideLayout(launched.page);
  const { page } = launched;
  await setDailyBudget(page, STARTER.general);
  await rail(page, 'roomsNav')
    .getByRole('button', { name: say('roomChatIn', { name: STARTER.room }), exact: true })
    .click();
  const box = composerOf(page, 'combobox');
  await expect(box).toBeFocused();

  const both = async (task: string) => {
    await mention(page, STARTER.general);
    await mention(page, STARTER.researcher);
    await page.keyboard.type(task);
    await page.keyboard.press('Enter');
  };
  // Message 1: both answer ($0.02 of General's $0.03).
  await both('draft the plan');
  await expect(speakers(page)).toHaveText([STARTER.general, STARTER.researcher]);
  await expect(runLine(page)).toHaveText(say('chatReplyDone'));

  // Message 2: General crosses its cap mid-run and is stopped; the Researcher still answers.
  await both('now the budget');
  await expect(speakers(page)).toHaveText([STARTER.general, STARTER.researcher, STARTER.general, STARTER.researcher]);
  await expect(notice(page)).toHaveText(say('budgetReachedDuringRoom', { name: STARTER.general, cap: CAP_SHOWN }));

  // Message 3 names General again: refused for the whole message, the words kept.
  await both('and the dates');
  await expect(notice(page)).toHaveText(say('budgetReachedBeforeRoom', { name: STARTER.general, cap: CAP_SHOWN }));
  await expect(box).toHaveValue(`@${STARTER.general} @${STARTER.researcher} and the dates`);

  // Leaving General out, the Researcher answers.
  await box.fill('');
  await mention(page, STARTER.researcher);
  await page.keyboard.type('just you');
  await page.keyboard.press('Enter');
  await expect(speakers(page)).toHaveCount(5);
  await expect(speakers(page).last()).toHaveText(STARTER.researcher);
  await expect(runLine(page)).toHaveText(say('chatReplyDone'));

  const runs = await readRuns(launched);
  expect(runs.map((r) => [r.botName, r.status, r.stoppedBy])).toEqual([
    [STARTER.general, 'done', null],
    [STARTER.researcher, 'done', null],
    [STARTER.general, 'cancelled', 'budget'],
    [STARTER.researcher, 'done', null],
    [STARTER.researcher, 'done', null],
  ]);
});
