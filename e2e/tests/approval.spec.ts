import { expect, test, type Locator, type Page } from '@playwright/test';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { isE2eBuild, launchApp, type LaunchedApp } from '../launch-app.js';
import { say } from '../team.js';

// P1-Q1 (second half), written test-first: shell call -> approval card -> Deny blocks the command.
// Every run plays the FakeEngine `approval` script (P1-Q2 harness): a text delta, a `shell` tool
// call with input { command: 'dir' }, then an approval gate. Approve plays 'The command ran.' plus
// usage 30/10; Deny plays 'The command did not run.' and no usage.
//
// Runs against P1-B6 (PolicyEngine, tool_run + approval rows, IPC approval.decide) and P1-F2b
// (card wired into the chat view, ~300 ms key guard after mount). Anything here that disagrees
// with the final design is a test to change, not a bug to build around.

const PROMPT = 'Please run the dir command in C:\\Users\\Public';
const DB_FILE_NAME = 'majarra.db';

// Strings the person sees, from apps/desktop/renderer/src/i18n/en.json.
const UI = {
  promptLabel: say('chatPromptLabel'),
  done: say('chatReplyDone'),
  // A plain chat has no bot to name.
  approvalTitle: say('approvalTitle', { name: say('approvalSomeone'), act: say('toolDoCommand') }),
  denied: say('approvalDenied', { what: say('toolThingCommand') }),
  approved: say('approvalApproved', { what: say('toolThingCommand') }),
  threads: say('threadsNav'),
  waiting: say('runWaiting'),
  // P7-B1: while a run is live, the composer's button queues the next message.
  queue: say('chatQueue'),
  // The button says what happens.
  approve: say('toolDoCommand').replace(/^./, (c) => c.toUpperCase()),
  deny: say('approvalDeny'),
  riskShell: say('riskShell'),
} as const;

// From FAKE_SCRIPTS.approval (packages/core/src/engines/fake-engine.ts).
const BEFORE_GATE = 'I need to run a command.';
const DENIED_TEXT = 'The command did not run.';
const APPROVED_TEXT = 'The command ran.';

/** Longer than the F2b key guard (~300 ms) plus the script's 5 ms steps, with margin for CI. */
const SETTLE_MS = 1_000;

interface ToolRunRow {
  id: string;
  run_id: string;
  tool: string;
  input_json: string | null;
  risk_class: string | null;
  status: string;
}

interface ApprovalRow {
  tool_run_id: string;
  decision: string;
}

interface Stored {
  runs: { id: string; status: string }[];
  toolRuns: ToolRunRow[];
  approvals: ApprovalRow[];
  usage: { run_id: string; input_tokens: number; output_tokens: number }[];
  messages: { role: string; text: string }[];
}

let launched: LaunchedApp | undefined;

test.beforeEach(() => {
  test.skip(!isE2eBuild(), 'dist/main.cjs is a shipped build; rebuild with MAJARRA_E2E_BUILD=1');
});

test.afterEach(async () => {
  await launched?.close();
  launched = undefined;
});

const composer = (page: Page) => page.getByRole('textbox', { name: UI.promptLabel, exact: true });
const status = (page: Page) => page.locator('.chat-notice');
const botMessages = (page: Page) => page.locator('.chat-log .msg--assistant');
const card = (page: Page) => page.getByRole('region', { name: UI.approvalTitle, exact: true });
const denyButton = (c: Locator) => c.getByRole('button', { name: UI.deny, exact: true });
const approveButton = (c: Locator) => c.getByRole('button', { name: UI.approve, exact: true });
/** The settled card: a record in the chat, with no button left on it. */
const record = (page: Page, name: string) => page.locator('.chat-log').getByRole('region', { name, exact: true });

async function sendPrompt(page: Page): Promise<void> {
  const box = composer(page);
  await expect(box).toBeVisible();
  await box.fill(PROMPT);
  await box.press('Enter');
}

/** The card for the script's `shell` call is on screen, showing exactly what will run. */
async function expectShellCard(page: Page): Promise<Locator> {
  const c = card(page);
  await expect(c).toBeVisible();
  await expect(c.locator('.approval-tool')).toHaveText('shell');
  await expect(c.locator('.approval-command')).toHaveText('dir');
  await expect(c.locator('.approval-risk')).toHaveText(UI.riskShell);
  await expect(c.locator('.approval-risk')).toHaveAttribute('data-risk', 'shell');
  // P1-F2a: focus starts on Deny, the safe choice.
  await expect(denyButton(c)).toBeFocused();
  return c;
}

/** Close the app so SQLite lets go of the file, then read the temp profile's database. */
async function readStore(app: LaunchedApp): Promise<Stored> {
  await app.app.close();
  const db = new DatabaseSync(path.join(app.profileDir, DB_FILE_NAME), { readOnly: true });
  try {
    const all = <T>(sql: string): T[] => db.prepare(sql).all() as unknown as T[];
    return {
      runs: all('SELECT id, status FROM run ORDER BY started_at'),
      toolRuns: all('SELECT id, run_id, tool, input_json, risk_class, status FROM tool_run ORDER BY created_at'),
      approvals: all('SELECT tool_run_id, decision FROM approval ORDER BY decided_at'),
      usage: all('SELECT run_id, input_tokens, output_tokens FROM usage_event ORDER BY created_at'),
      messages: all('SELECT role, text FROM message ORDER BY created_at, rowid'),
    };
  } finally {
    db.close();
  }
}

/** Deny was final: the command never ran, the thread says so, nothing was billed. */
async function expectDenied(page: Page, app: LaunchedApp, c: Locator): Promise<void> {
  // The question leaves the message box; the thread keeps a record of it that can't be decided again.
  await expect(record(page, UI.denied)).toHaveAttribute('data-decision', 'denied');
  await expect(record(page, UI.denied).locator('.approval-command')).toHaveText('dir');
  await expect(record(page, UI.denied).getByRole('button')).toHaveCount(0);
  await expect(c).toHaveCount(0);
  await expect(status(page)).toHaveText(UI.done);
  await expect(botMessages(page).last()).toHaveText(BEFORE_GATE + DENIED_TEXT);
  // A late Ctrl+Enter, which was the yes while the question was there, changes nothing.
  await page.keyboard.press('Control+Enter');
  await page.waitForTimeout(SETTLE_MS);
  await expect(page.getByText(APPROVED_TEXT)).toHaveCount(0);

  const stored = await readStore(app);
  expect(stored.runs).toMatchObject([{ status: 'done' }]);
  expect(stored.toolRuns).toHaveLength(1);
  expect(stored.toolRuns[0]).toMatchObject({ run_id: stored.runs[0]?.id, tool: 'shell', status: 'denied' });
  expect(JSON.parse(stored.toolRuns[0]?.input_json ?? 'null')).toEqual({ command: 'dir' });
  expect(stored.approvals).toEqual([{ tool_run_id: stored.toolRuns[0]?.id, decision: 'denied' }]);
  expect(stored.messages.map((m) => m.text).join('\n')).not.toContain(APPROVED_TEXT);
  expect(stored.usage).toEqual([]);
}

test.describe('approval card (P1-F2b + P1-B6)', () => {
  test('Deny by click: the shell command never runs and the thread shows it was denied', async () => {
    launched = await launchApp({ fakeScript: 'approval' });
    const { page } = launched;

    await sendPrompt(page);
    const c = await expectShellCard(page);
    await expect(botMessages(page).last()).toHaveText(BEFORE_GATE);

    // Pending: nothing past the gate has streamed while the card waits.
    await page.waitForTimeout(SETTLE_MS);
    await expect(page.getByText(DENIED_TEXT)).toHaveCount(0);
    await expect(page.getByText(APPROVED_TEXT)).toHaveCount(0);

    await denyButton(c).click();
    await expectDenied(page, launched, c);
  });

  test('Deny by keyboard: Space on the focused Deny, after the guard, denies', async () => {
    launched = await launchApp({ fakeScript: 'approval' });
    const { page } = launched;

    await sendPrompt(page);
    const c = await expectShellCard(page);
    await page.waitForTimeout(SETTLE_MS);
    await page.keyboard.press('Space');
    await expectDenied(page, launched, c);
  });

  test('Space held through mount decides nothing; Enter on the card decides nothing', async () => {
    launched = await launchApp({ fakeScript: 'approval' });
    const { page } = launched;

    // Press Space right after sending and keep it down (auto-repeat) until the card has mounted,
    // and taken focus, then release inside the guard window. A Space keyup on a focused button is
    // a click, so without the F2b guard this would Deny. The cursor is out of the box first: words
    // being written there would keep it (ChatViewApproval.test.tsx).
    await sendPrompt(page);
    await composer(page).blur();
    await page.keyboard.down('Space');
    const c = card(page);
    const deadline = Date.now() + 10_000;
    while (!(await c.isVisible())) {
      if (Date.now() > deadline) throw new Error('approval card never mounted');
      await page.keyboard.down('Space'); // repeat keydown, as a held key sends
    }
    await expect(denyButton(c)).toBeFocused();
    for (let i = 0; i < 3; i += 1) await page.keyboard.down('Space');
    await page.keyboard.up('Space');

    // Enter never decides (P1-F2a), even after the guard: not on the card, not from the box.
    await page.waitForTimeout(SETTLE_MS);
    await page.keyboard.press('Enter');
    await composer(page).press('Enter');
    await page.waitForTimeout(SETTLE_MS);

    // Still pending: card live, no decision, nothing past the gate streamed.
    await expect(c).not.toHaveAttribute('data-decision', /.+/);
    await expect(denyButton(c)).not.toHaveAttribute('aria-disabled', 'true');
    await expect(approveButton(c)).not.toHaveAttribute('aria-disabled', 'true');
    await expect(page.getByText(DENIED_TEXT)).toHaveCount(0);
    await expect(page.getByText(APPROVED_TEXT)).toHaveCount(0);

    // The guard only swallows early keys: a real click still decides.
    await denyButton(c).click();
    await expectDenied(page, launched, c);
  });

  test('Approve by click: the command runs and usage is billed (control case)', async () => {
    launched = await launchApp({ fakeScript: 'approval' });
    const { page } = launched;

    await sendPrompt(page);
    const c = await expectShellCard(page);
    await page.waitForTimeout(SETTLE_MS);
    await approveButton(c).click();

    await expect(record(page, UI.approved)).toHaveAttribute('data-decision', 'approved');
    await expect(status(page)).toHaveText(UI.done);
    await expect(botMessages(page).last()).toHaveText(BEFORE_GATE + APPROVED_TEXT);
    await expect(page.getByText(DENIED_TEXT)).toHaveCount(0);

    const stored = await readStore(launched);
    // The approval row keeps the decision ('approved'); since P1-B6b the tool_run moves on to
    // 'done' once the engine reports the tool finished (the FakeEngine reports it after Approve).
    expect(stored.toolRuns).toMatchObject([{ tool: 'shell', status: 'done' }]);
    expect(stored.approvals).toEqual([{ tool_run_id: stored.toolRuns[0]?.id, decision: 'approved' }]);
    expect(stored.usage).toMatchObject([{ run_id: stored.runs[0]?.id, input_tokens: 30, output_tokens: 10 }]);
  });

  // P1-F2c (P1-B9 listPending): the card lives in renderer state, so a reload used to drop it
  // and leave the run busy until the 5-minute timeout Deny. Now it comes back with the thread.
  test('reload while the run waits: the card is back and Deny still blocks', async () => {
    launched = await launchApp({ fakeScript: 'approval' });
    const { page } = launched;

    await sendPrompt(page);
    await expectShellCard(page);

    await page.reload();
    await expect(composer(page)).toBeVisible();
    // A reload opens a new chat; the waiting chat is in the sidebar.
    const recent = page.getByRole('list', { name: UI.threads, exact: true });
    await recent.getByRole('button').first().click();

    const c = card(page);
    await expect(c).toBeVisible();
    await expect(card(page)).toHaveCount(1);
    await expect(c.locator('.approval-tool')).toHaveText('shell');
    await expect(c.locator('.approval-command')).toHaveText('dir');
    await expect(c).not.toHaveAttribute('data-decision', /.+/);
    // The run is still live: the composer holds and the run line says it waits on the card.
    await expect(status(page)).toHaveText(UI.waiting);
    await expect(page.getByRole('button', { name: UI.queue, exact: true })).toHaveAttribute('aria-disabled', 'true');
    await expect(page.getByText(DENIED_TEXT)).toHaveCount(0);

    await page.waitForTimeout(SETTLE_MS);
    await denyButton(c).click();

    await expect(record(page, UI.denied)).toHaveAttribute('data-decision', 'denied');
    await expect(status(page)).toHaveText(UI.done);
    // Only what came after the gate streams into the reopened view; the store keeps the whole reply.
    await expect(botMessages(page).last()).toContainText(DENIED_TEXT);
    await page.waitForTimeout(SETTLE_MS);
    await expect(page.getByText(APPROVED_TEXT)).toHaveCount(0);

    const stored = await readStore(launched);
    expect(stored.runs).toMatchObject([{ status: 'done' }]);
    expect(stored.toolRuns).toMatchObject([{ tool: 'shell', status: 'denied' }]);
    expect(stored.approvals).toEqual([{ tool_run_id: stored.toolRuns[0]?.id, decision: 'denied' }]);
    expect(stored.messages.map((m) => m.text).join('\n')).not.toContain(APPROVED_TEXT);
    expect(stored.usage).toEqual([]);
  });
});
