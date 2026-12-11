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
  type Locale,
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
async function openStarterRoom(page: Page, locale: Locale): Promise<void> {
  const team = STARTER[locale];
  await rail(page, locale, 'roomsNav')
    .getByRole('button', { name: say(locale, 'roomChatIn', { name: team.room }), exact: true })
    .click();
  await expect(chat(page).getByRole('combobox', { name: say(locale, 'chatPromptLabel') })).toBeFocused();
}

/** Send what is in the box and wait until every routed member has answered. */
async function sendAndWait(page: Page, locale: Locale, answers: number): Promise<void> {
  const before = await speakers(page).count();
  await page.keyboard.press('Enter');
  await expect(speakers(page)).toHaveCount(before + answers);
  await expect(runLine(page)).toHaveText(say(locale, 'chatReplyDone'));
}

test('AC14 (Arabic): a mention picked in the autocomplete routes to that member only; two answer in order; untagged goes to the lead', async () => {
  launched = await launchApp({ locale: 'ar', fakeScript: 'costed' });
  await useWideLayout(launched.page);
  const { page } = launched;
  const team = STARTER.ar;
  await openStarterRoom(page, 'ar');
  // The hint says who an untagged message goes to: the lead.
  await expect(chat(page).getByText(say('ar', 'roomComposerHint', { name: team.general }), { exact: false })).toBeVisible();

  // "@" lists the three members, the lead first and marked.
  await page.keyboard.type('@');
  const list = chat(page).getByRole('listbox', { name: say('ar', 'roomMentionList') });
  await expect(list.getByRole('option')).toHaveText([
    `${team.general}${say('ar', 'roomMentionLead')}`,
    team.researcher,
    team.operator,
  ]);

  // 1. One member, picked from the list: only the Researcher answers, under its own name.
  await page.keyboard.type(team.researcher.slice(0, 3));
  await expect(list.getByRole('option')).toHaveText([team.researcher]);
  await page.keyboard.press('Enter');
  await page.keyboard.type('ابحث عن موعد إطلاق القمر الصناعي');
  const box = chat(page).getByRole('combobox', { name: say('ar', 'chatPromptLabel') });
  await expect(box).toHaveValue(`@${team.researcher} ابحث عن موعد إطلاق القمر الصناعي`);
  await sendAndWait(page, 'ar', 1);
  await expect(speakers(page)).toHaveText([team.researcher]);
  await expect(replies(page).last().getByRole('article')).toHaveText(COSTED_REPLY);

  // 2. "@A … @B": the Computer operator first, then General, in the order written.
  await mention(page, 'ar', team.operator);
  await page.keyboard.type('افتح الملف، ثم ');
  await mention(page, 'ar', team.general);
  await page.keyboard.type('لخّصه');
  await sendAndWait(page, 'ar', 2);
  await expect(speakers(page)).toHaveText([team.researcher, team.operator, team.general]);

  // 3. No mention: the lead (General) answers, nobody else.
  await page.keyboard.type('شكرًا لكم');
  await sendAndWait(page, 'ar', 1);
  await expect(speakers(page)).toHaveText([team.researcher, team.operator, team.general, team.general]);
  await expect(page.getByRole('alert')).toHaveCount(0);

  // The store agrees: one run per routed member, in order, each recorded under its own bot.
  const runs = await readRuns(launched);
  expect(runs.map((r) => [r.botName, r.status])).toEqual([
    [team.researcher, 'done'],
    [team.operator, 'done'],
    [team.general, 'done'],
    [team.general, 'done'],
  ]);
});

test('AC9 / Phase 2 exit (English): the 3-bot team answers one task with a visible per-bot cost breakdown', async () => {
  launched = await launchApp({ locale: 'en', fakeScript: 'costed' });
  await useWideLayout(launched.page);
  const { page } = launched;
  const team = STARTER.en;
  const members = [team.general, team.researcher, team.operator];
  const cost = `$${COSTED_TURN_USD.toFixed(2)}`;
  await openStarterRoom(page, 'en');

  // One task for the whole team: each member tagged through the autocomplete.
  for (const name of members) {
    await mention(page, 'en', name);
  }
  await page.keyboard.type('plan the launch together');
  await sendAndWait(page, 'en', 3);

  // In the chat: three replies, each under its member's name with its own cost chip.
  await expect(speakers(page)).toHaveText(members);
  const costChips = replies(page).locator('.reply-chip[data-kind="cost"] bdi');
  await expect(costChips).toHaveText([cost, cost, cost]);

  // On the usage screen: today's run table names each member and what its run cost.
  await page.getByRole('button', { name: say('en', 'usageOpen'), exact: true }).click();
  const table = chat(page).locator('table.usage-table--runs');
  await expect(table).toBeVisible();
  const rows = table.locator('tbody tr');
  await expect(rows).toHaveCount(3);
  const breakdown = await rows.evaluateAll((trs) =>
    trs.map((tr) => [
      tr.querySelector('.usage-thread-meta')?.textContent ?? '',
      tr.querySelectorAll('td.num')[4]?.textContent ?? '',
    ]),
  );
  expect(breakdown.sort()).toEqual(members.map((name) => [name, cost]).sort());

  const runs = await readRuns(launched);
  expect(runs.map((r) => [r.botName, r.costUsd])).toEqual(members.map((name) => [name, COSTED_TURN_USD]));
});
