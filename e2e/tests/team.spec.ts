import { expect, test, type Page } from '@playwright/test';
import { isE2eBuild, launchApp, type LaunchedApp } from '../launch-app.js';
import {
  chat,
  COSTED_REPLY,
  COSTED_TURN_USD,
  mention,
  rail,
  useWideLayout,
  readRuns,
  replies,
  runLine,
  say,
  speakers,
  STARTER,
} from '../team.js';

// P2-Q1: the starter team (P2-B6) in its room, end to end through the real main process,
// orchestrator, router and SQLite store; only the engine is scripted (MAJARRA_FAKE_SCRIPT=costed,
// every turn priced at COSTED_TURN_USD).
// - AC14 (P2-B2 routing): "@" + a member picked in the autocomplete reaches only that member, and
//   its reply is labelled with its name; "@A … @B" answers in that order; an untagged message
//   goes to the room lead (General).
// - AC9 / Phase 2 exit: a 3-bot team answers one task, and the cost is broken down per bot: each
//   reply carries its own cost chip, and the usage screen's run table names each member and its
//   cost for that message.

let launched: LaunchedApp | undefined;

test.beforeEach(() => {
  test.skip(!isE2eBuild(), 'dist/main.cjs is a shipped build; rebuild with MAJARRA_E2E_BUILD=1');
});

test.afterEach(async () => {
  await launched?.close();
  launched = undefined;
});

/** Open a new chat in the starter room; the composer has the cursor. */
async function openStarterRoom(page: Page): Promise<void> {
  await rail(page, 'roomsNav')
    .getByRole('button', { name: say('roomChatIn', { name: STARTER.room }), exact: true })
    .click();
  await expect(chat(page).getByRole('combobox', { name: say('chatPromptLabel') })).toBeFocused();
}

/** Send what is in the box and wait until every routed member has answered. */
async function sendAndWait(page: Page, answers: number): Promise<void> {
  const before = await speakers(page).count();
  await page.keyboard.press('Enter');
  await expect(speakers(page)).toHaveCount(before + answers);
  await expect(runLine(page)).toHaveText(say('chatReplyDone'));
}

test('AC14: a mention picked in the autocomplete routes to that member only; two answer in order; untagged goes to the lead', async () => {
  launched = await launchApp({ fakeScript: 'costed' });
  await useWideLayout(launched.page);
  const { page } = launched;
  await openStarterRoom(page);
  // The hint says who an untagged message goes to: the lead.
  await expect(chat(page).getByText(say('roomComposerHint', { name: STARTER.general }), { exact: false })).toBeVisible();

  // "@" lists the three members, the lead first and marked.
  await page.keyboard.type('@');
  const list = chat(page).getByRole('listbox', { name: say('roomMentionList') });
  await expect(list.getByRole('option')).toHaveText([
    `${STARTER.general}${say('roomMentionLead')}`,
    STARTER.researcher,
    STARTER.operator,
  ]);

  // 1. One member, picked from the list: only the Researcher answers, under its own name.
  await page.keyboard.type(STARTER.researcher.slice(0, 3));
  await expect(list.getByRole('option')).toHaveText([STARTER.researcher]);
  await page.keyboard.press('Enter');
  await page.keyboard.type('find the satellite launch date');
  const box = chat(page).getByRole('combobox', { name: say('chatPromptLabel') });
  await expect(box).toHaveValue(`@${STARTER.researcher} find the satellite launch date`);
  await sendAndWait(page, 1);
  await expect(speakers(page)).toHaveText([STARTER.researcher]);
  await expect(replies(page).last().getByRole('article')).toHaveText(COSTED_REPLY);

  // 2. "@A … @B": the Computer operator first, then General, in the order written.
  await mention(page, STARTER.operator);
  await page.keyboard.type('open the file, then ');
  await mention(page, STARTER.general);
  await page.keyboard.type('summarise it');
  await sendAndWait(page, 2);
  await expect(speakers(page)).toHaveText([STARTER.researcher, STARTER.operator, STARTER.general]);

  // 3. No mention: the lead (General) answers, nobody else.
  await page.keyboard.type('thank you all');
  await sendAndWait(page, 1);
  await expect(speakers(page)).toHaveText([STARTER.researcher, STARTER.operator, STARTER.general, STARTER.general]);
  await expect(page.getByRole('alert')).toHaveCount(0);

  // The store agrees: one run per routed member, in order, each recorded under its own bot.
  const runs = await readRuns(launched);
  expect(runs.map((r) => [r.botName, r.status])).toEqual([
    [STARTER.researcher, 'done'],
    [STARTER.operator, 'done'],
    [STARTER.general, 'done'],
    [STARTER.general, 'done'],
  ]);
});

test('AC9 / Phase 2 exit: the 3-bot team answers one task with a visible per-bot cost breakdown', async () => {
  launched = await launchApp({ fakeScript: 'costed' });
  await useWideLayout(launched.page);
  const { page } = launched;
  const members = [STARTER.general, STARTER.researcher, STARTER.operator];
  const cost = `$${COSTED_TURN_USD.toFixed(2)}`;
  await openStarterRoom(page);

  // One task for the whole team: each member tagged through the autocomplete.
  for (const name of members) {
    await mention(page, name);
  }
  await page.keyboard.type('plan the launch together');
  await sendAndWait(page, 3);

  // In the chat: three replies, each under its member's name with its own cost chip.
  await expect(speakers(page)).toHaveText(members);
  const costChips = replies(page).locator('.reply-chip[data-kind="cost"] bdi');
  await expect(costChips).toHaveText([cost, cost, cost]);

  // On the usage screen: today's run table names each member, and says its plan paid: no price there.
  await page.getByRole('button', { name: say('usageOpen'), exact: true }).click();
  const table = chat(page).locator('table.usage-table--runs');
  await expect(table).toBeVisible();
  const rows = table.locator('tbody tr');
  await expect(rows).toHaveCount(3);
  const breakdown = await rows.evaluateAll((trs) =>
    trs.map((tr) => [
      tr.querySelector('.usage-thread-meta')?.textContent ?? '',
      tr.querySelector('.usage-paid')?.textContent ?? '',
    ]),
  );
  expect(breakdown.sort()).toEqual(members.map((name) => [name, say('usagePaidPlan')]).sort());

  const runs = await readRuns(launched);
  expect(runs.map((r) => [r.botName, r.costUsd])).toEqual(members.map((name) => [name, COSTED_TURN_USD]));
});
