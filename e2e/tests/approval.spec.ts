import { expect, test, type Locator, type Page } from '@playwright/test';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { isE2eBuild, launchApp, type LaunchedApp } from '../launch-app.js';

/** The id FakeEngine's approval script uses. B6a: the renderer only ever sees the PolicyEngine's own id. */
const ENGINE_APPROVAL_ID = 'ap-shell';
/** Short approval timeout for the timeout test (E2E builds only, through MAJARRA_APPROVAL_TIMEOUT_MS). */
const SHORT_TIMEOUT_MS = 1_500;

// P1-Q1 (second half), written test-first: shell call -> approval card -> Deny blocks the command.
// Every run plays the FakeEngine `approval` script (P1-Q2 harness): a text delta, a `shell` tool
// call with input { command: 'dir' }, then an approval gate. Approve plays 'تم تنفيذ الأمر.' plus
// usage 30/10; Deny plays 'لم يُنفَّذ الأمر.' and no usage.
//
// P1-B6/B6a (PolicyEngine, tool_run + approval rows, IPC approval.decide, per-run approval ids)
// is on main: the "approval.decide over IPC" tests below run now, with no card UI.
// The "approval card" tests wait on P1-F2b (card wired into the chat view, ~300 ms key guard
// after mount) and stay fixme until it lands. Anything here that disagrees with the final design
// is a test to change, not a bug to build around.

const ARABIC_PROMPT = 'شغّل الأمر dir في C:\\Users\\Public لو سمحت';
const DB_FILE_NAME = 'majarra.db';

// Strings the person sees, from apps/desktop/renderer/src/i18n/ar.json.
const AR = {
  promptLabel: 'رسالتك',
  done: 'وصل الرد.',
  approvalTitle: 'البوت يستأذنك',
  approve: 'اسمح',
  deny: 'ارفض',
  riskShell: 'يشغّل أمرًا على جهازك',
} as const;

// From FAKE_SCRIPTS.approval (packages/core/src/engines/fake-engine.ts).
const BEFORE_GATE = 'أحتاج إلى تشغيل أمر.';
const DENIED_TEXT = 'لم يُنفَّذ الأمر.';
const APPROVED_TEXT = 'تم تنفيذ الأمر.';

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
  decided_by: string;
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

const composer = (page: Page) => page.getByRole('textbox', { name: AR.promptLabel, exact: true });
const status = (page: Page) => page.locator('.chat-notice');
const botMessages = (page: Page) => page.locator('.chat-log .msg--assistant');
const card = (page: Page) => page.getByRole('region', { name: AR.approvalTitle, exact: true });
const denyButton = (c: Locator) => c.getByRole('button', { name: AR.deny, exact: true });
const approveButton = (c: Locator) => c.getByRole('button', { name: AR.approve, exact: true });

async function sendPrompt(page: Page): Promise<void> {
  const box = composer(page);
  await expect(box).toBeVisible();
  await box.fill(ARABIC_PROMPT);
  await box.press('Enter');
}

/** The card for the script's `shell` call is on screen, showing exactly what will run. */
async function expectShellCard(page: Page): Promise<Locator> {
  const c = card(page);
  await expect(c).toBeVisible();
  await expect(c.locator('.approval-tool')).toHaveText('shell');
  await expect(c.locator('.approval-command')).toHaveText('dir');
  await expect(c.locator('.approval-risk')).toHaveText(AR.riskShell);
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
      approvals: all('SELECT tool_run_id, decision, decided_by FROM approval ORDER BY decided_at'),
      usage: all('SELECT run_id, input_tokens, output_tokens FROM usage_event ORDER BY created_at'),
      messages: all('SELECT role, text FROM message ORDER BY created_at, rowid'),
    };
  } finally {
    db.close();
  }
}

/** Deny was final: the command never ran, the thread says so, nothing was billed. */
async function expectDenied(page: Page, app: LaunchedApp, c: Locator): Promise<void> {
  // The thread shows the denied state: the card stays, marked denied, and can't be decided again.
  await expect(c).toHaveAttribute('data-decision', 'denied');
  await expect(denyButton(c)).toHaveAttribute('aria-disabled', 'true');
  await expect(approveButton(c)).toHaveAttribute('aria-disabled', 'true');
  await expect(status(page)).toHaveText(AR.done);
  await expect(botMessages(page).last()).toHaveText(BEFORE_GATE + DENIED_TEXT);
  // A late Approve click on the decided card changes nothing.
  await approveButton(c).click({ force: true });
  await page.waitForTimeout(SETTLE_MS);
  await expect(page.getByText(APPROVED_TEXT)).toHaveCount(0);

  const stored = await readStore(app);
  expect(stored.runs).toMatchObject([{ status: 'done' }]);
  expect(stored.toolRuns).toHaveLength(1);
  expect(stored.toolRuns[0]).toMatchObject({ run_id: stored.runs[0]?.id, tool: 'shell', status: 'denied' });
  expect(JSON.parse(stored.toolRuns[0]?.input_json ?? 'null')).toEqual({ command: 'dir' });
  expect(stored.approvals).toEqual([{ tool_run_id: stored.toolRuns[0]?.id, decision: 'denied', decided_by: 'user' }]);
  expect(stored.messages.map((m) => m.text).join('\n')).not.toContain(APPROVED_TEXT);
  expect(stored.usage).toEqual([]);
}

interface SeenEvent {
  type: string;
  approvalId?: string;
  text?: string;
  status?: string;
}

interface IpcResult {
  ok: boolean;
  data?: { approvalId: string; decision: string };
  error?: { code: string };
}

interface GateReached {
  threadId: string;
  approvalId: string;
}

/**
 * Create a thread over IPC, send the prompt and wait for the approval_request push. The run keeps
 * streaming into window.__approvalRun, so runEnd() can collect it later. No UI involved.
 */
async function reachGate(page: Page): Promise<GateReached> {
  return page.evaluate(async (text) => {
    interface Bridge {
      invoke(channel: string, payload: unknown): Promise<unknown>;
      onRunEvent(listener: (payload: unknown) => void): () => void;
    }
    interface Res<T> {
      ok: boolean;
      data: T;
      error?: { code: string };
    }
    const bridge = (window as unknown as { majarra: Bridge }).majarra;
    const call = async <T>(channel: string, payload: unknown): Promise<T> => {
      const res = (await bridge.invoke(channel, payload)) as Res<T>;
      if (!res.ok) throw new Error(`${channel} failed: ${res.error?.code ?? 'unknown'}`);
      return res.data;
    };
    const thread = await call<{ id: string }>('thread.create', { title: 'P1-Q1 approval IPC' });
    const events: { type: string; approvalId?: string }[] = [];
    let gateAt = 0;
    let resolveGate: (id: string) => void = () => undefined;
    const gate = new Promise<string>((resolve) => {
      resolveGate = resolve;
    });
    // Subscribe before sending, so the first event cannot slip past.
    const ended = new Promise<number>((resolve) => {
      const off = bridge.onRunEvent((raw) => {
        const payload = raw as { threadId: string; event: { type: string; approvalId?: string } };
        if (payload.threadId !== thread.id) return;
        events.push(payload.event);
        if (payload.event.type === 'approval_request') {
          gateAt = performance.now();
          resolveGate(payload.event.approvalId ?? '');
        }
        if (payload.event.type === 'result' || payload.event.type === 'error') {
          off();
          resolve(gateAt === 0 ? -1 : performance.now() - gateAt);
        }
      });
    });
    (window as unknown as { __approvalRun: unknown }).__approvalRun = { events, ended };
    await call('thread.send', { threadId: thread.id, text });
    const approvalId = await Promise.race([
      gate,
      new Promise<never>((_, reject) => setTimeout(() => reject(new Error('no approval_request within 10 s')), 10_000)),
    ]);
    return { threadId: thread.id, approvalId };
  }, ARABIC_PROMPT);
}

/** Wait for the run started by reachGate() to end. msAfterGate: time from approval_request to the end. */
async function runEnd(page: Page): Promise<{ events: SeenEvent[]; msAfterGate: number }> {
  return page.evaluate(async () => {
    const run = (window as unknown as { __approvalRun: { events: SeenEvent[]; ended: Promise<number> } })
      .__approvalRun;
    const msAfterGate = await Promise.race([
      run.ended,
      new Promise<never>((_, reject) => setTimeout(() => reject(new Error('run did not end within 15 s')), 15_000)),
    ]);
    return { events: run.events, msAfterGate };
  });
}

async function decide(page: Page, approvalId: string, decision: 'approve' | 'deny'): Promise<IpcResult> {
  return page.evaluate(
    async (req) =>
      (await (
        window as unknown as { majarra: { invoke(c: string, p: unknown): Promise<unknown> } }
      ).majarra.invoke('approval.decide', req)) as IpcResult,
    { approvalId, decision },
  );
}

const replyText = (events: SeenEvent[]): string =>
  events.map((e) => (e.type === 'text_delta' ? (e.text ?? '') : '')).join('');

test.describe('approval.decide over IPC (P1-B6 + B6a, no card UI)', () => {
  test('a stale or unknown approvalId gets NOT_FOUND and changes nothing', async () => {
    launched = await launchApp({ fakeScript: 'approval' });
    const { page } = launched;

    const { approvalId } = await reachGate(page);
    // B6a: the renderer gets the PolicyEngine's own id, never the engine's reusable one.
    expect(approvalId).not.toBe('');
    expect(approvalId).not.toBe(ENGINE_APPROVAL_ID);

    // Ids that were never handed out are not found, including the engine's own id.
    for (const id of ['no-such-approval', ENGINE_APPROVAL_ID]) {
      expect(await decide(page, id, 'approve')).toMatchObject({ ok: false, error: { code: 'NOT_FOUND' } });
    }

    // The real id still works: Deny is recorded and returned.
    expect(await decide(page, approvalId, 'deny')).toEqual({ ok: true, data: { approvalId, decision: 'denied' } });
    const { events } = await runEnd(page);
    expect(replyText(events)).toBe(BEFORE_GATE + DENIED_TEXT);
    expect(events.at(-1)).toMatchObject({ type: 'result', status: 'completed' });

    // Now stale: a second decision, even a different one, is NOT_FOUND and cannot flip the Deny.
    expect(await decide(page, approvalId, 'approve')).toMatchObject({ ok: false, error: { code: 'NOT_FOUND' } });
    expect(await decide(page, approvalId, 'deny')).toMatchObject({ ok: false, error: { code: 'NOT_FOUND' } });

    const stored = await readStore(launched);
    expect(stored.runs).toMatchObject([{ status: 'done' }]);
    expect(stored.toolRuns).toMatchObject([{ tool: 'shell', status: 'denied', risk_class: 'high' }]);
    expect(stored.approvals).toEqual([{ tool_run_id: stored.toolRuns[0]?.id, decision: 'denied', decided_by: 'user' }]);
    expect(stored.messages.map((m) => m.text).join('\n')).not.toContain(APPROVED_TEXT);
    expect(stored.usage).toEqual([]);
  });

  test('no answer within the timeout counts as Deny, decided_by timeout', async () => {
    launched = await launchApp({ fakeScript: 'approval', approvalTimeoutMs: SHORT_TIMEOUT_MS });
    const { page } = launched;

    const { approvalId } = await reachGate(page);
    // Nobody answers. The PolicyEngine denies on its own once the timeout passes.
    const { events, msAfterGate } = await runEnd(page);
    // Denied by the timer, not straight away (lower bound leaves room for IPC delivery lag).
    expect(msAfterGate).toBeGreaterThan(SHORT_TIMEOUT_MS - 500);
    expect(replyText(events)).toBe(BEFORE_GATE + DENIED_TEXT);
    expect(events.at(-1)).toMatchObject({ type: 'result', status: 'completed' });
    expect(events.some((e) => e.type === 'usage')).toBe(false);

    // A late answer is stale.
    expect(await decide(page, approvalId, 'approve')).toMatchObject({ ok: false, error: { code: 'NOT_FOUND' } });

    const stored = await readStore(launched);
    expect(stored.runs).toMatchObject([{ status: 'done' }]);
    expect(stored.toolRuns).toMatchObject([{ tool: 'shell', status: 'denied' }]);
    expect(stored.approvals).toEqual([
      { tool_run_id: stored.toolRuns[0]?.id, decision: 'denied', decided_by: 'timeout' },
    ]);
    expect(stored.messages.map((m) => m.text).join('\n')).not.toContain(APPROVED_TEXT);
    expect(stored.usage).toEqual([]);
  });
});

test.describe('approval card (P1-F2b + P1-B6)', () => {
  test.fixme(true, 'Needs P1-F2b (card wired into the chat view, decision state, key guard)');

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

    // Press Space right after sending and keep it down (auto-repeat) until the card has mounted
    // and taken focus, then release inside the guard window. A Space keyup on a focused button is
    // a click, so without the F2b guard this would Deny.
    await sendPrompt(page);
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

    // Enter never decides (P1-F2a), even after the guard.
    await page.waitForTimeout(SETTLE_MS);
    await page.keyboard.press('Enter');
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

    await expect(c).toHaveAttribute('data-decision', 'approved');
    await expect(status(page)).toHaveText(AR.done);
    await expect(botMessages(page).last()).toHaveText(BEFORE_GATE + APPROVED_TEXT);
    await expect(page.getByText(DENIED_TEXT)).toHaveCount(0);

    const stored = await readStore(launched);
    // B6 records the decision as the tool_run status; the approval script sends no tool_result.
    expect(stored.toolRuns).toMatchObject([{ tool: 'shell', status: 'approved' }]);
    expect(stored.approvals).toEqual([{ tool_run_id: stored.toolRuns[0]?.id, decision: 'approved', decided_by: 'user' }]);
    expect(stored.usage).toMatchObject([{ run_id: stored.runs[0]?.id, input_tokens: 30, output_tokens: 10 }]);
  });
});
