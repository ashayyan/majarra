import { expect, test, type Page } from '@playwright/test';
import { appendFileSync } from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { isE2eBuild, launchApp, type LaunchedApp } from '../launch-app.js';
import {
  OVERHEAD_P95_BUDGET_MS,
  SPEED_RUNS,
  evaluateBudget,
  formatSummaryMarkdown,
  overheadsFromRuns,
  summarize,
} from '../speed-budget.js';

// P1.5-Q1 (PLAN AC18): speed budget in CI, on Windows and Ubuntu.
//
// One thread, SPEED_RUNS (20) messages typed in the composer, each answered by the FakeEngine
// `timed` script. For every run main's orchestrator stamps t_first_token when the engine's first
// text arrives and t_first_paint when the renderer reports, after the paint, that the text is on
// screen (run.reportPaint, P1.5-F1). Majarra overhead = t_first_paint - t_first_token; its p95
// over the 20 runs must stay under 150 ms. The numbers (count, p50, p95, max) go to the GitHub job
// summary ($GITHUB_STEP_SUMMARY) before the budget is asserted, so a failing run still shows them.
//
// Warm engine: the first message starts the thread's engine (warm = 0, t_spawn set), every
// follow-up must reuse it (warm = 1, no t_spawn). The orchestrator records warm = 1 for a turn
// whose engine reported no spawn (ADR 0001); FakeEngine reports spawn/init only on a thread's
// first turn, like the Claude adapter's warm process. So this checks the orchestrator's record and
// the thread plumbing end to end, not a real process; real cold vs warm numbers are P1.5-Q2.
//
// Proving the guard: E2E builds honour MAJARRA_E2E_SLOW_PAINT_MS=<ms> (apps/desktop/main/src/
// fake-script.ts): main sleeps that long before it records each first paint. Setting it to 300
// (Actions: run the CI workflow by hand with the slow_paint_ms input, or set it locally before
// `pnpm --filter @majarra/e2e e2e tests/speed.spec.ts`) makes this spec, and so the job, fail.
// The evaluator's failure path is also unit-tested without Electron in unit/speed-budget.test.ts.
// The shipped build carries none of this (.github/scripts/check-shipped-bundle.mjs).

const DB_FILE_NAME = 'majarra.db';
const SLOW_PAINT_ENV = 'MAJARRA_E2E_SLOW_PAINT_MS';
/** How long one run may take to show done and its first paint before the spec reads on anyway. */
const RUN_SETTLE_MS = 15_000;

const AR = { promptLabel: 'رسالتك' } as const;

interface SpeedRow {
  id: string;
  thread_id: string;
  status: string;
  t_spawn: number | null;
  t_first_token: number | null;
  t_first_paint: number | null;
  warm: number | null;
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
const userMessages = (page: Page) => page.locator('.chat-log .msg--user');
const logRows = (page: Page) => page.locator('.chat-log li[aria-setsize]');
const streamingReply = (page: Page) => page.locator('.chat-log .msg--assistant[aria-busy="true"]');

function readRuns(profileDir: string): SpeedRow[] {
  const db = new DatabaseSync(path.join(profileDir, DB_FILE_NAME), { readOnly: true });
  try {
    return db
      .prepare(
        `SELECT id, thread_id, status, t_spawn, t_first_token, t_first_paint, warm
           FROM run ORDER BY started_at, rowid`,
      )
      .all() as unknown as SpeedRow[];
  } finally {
    db.close();
  }
}

/**
 * Wait until `count` runs are finished and each has its first paint recorded, reading the live
 * database (WAL, read-only). Each run settles before the next message, so one slow report cannot
 * overlap the next run. Gives up quietly after RUN_SETTLE_MS: the budget then reports what is missing.
 */
async function waitForSettledRuns(app: LaunchedApp, count: number): Promise<void> {
  const deadline = Date.now() + RUN_SETTLE_MS;
  while (Date.now() < deadline) {
    try {
      const rows = readRuns(app.profileDir);
      if (rows.length >= count && rows.every((r) => r.status !== 'running' && r.t_first_paint !== null)) return;
    } catch {
      // The app may hold a write lock for a moment; read again.
    }
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
}

function slowPaintMs(): number {
  const raw = process.env[SLOW_PAINT_ENV]?.trim() ?? '';
  return /^\d+$/.test(raw) ? Number(raw) : 0;
}

function postSummary(markdown: string): void {
  process.stdout.write(`${markdown}\n`);
  const file = process.env['GITHUB_STEP_SUMMARY'];
  if (file) appendFileSync(file, `${markdown}\n`);
}

test(`speed: Majarra overhead from first token to paint stays under ${OVERHEAD_P95_BUDGET_MS} ms (p95 of ${SPEED_RUNS}); follow-ups reuse the warm engine`, async () => {
  // 20 short runs take a few seconds; a seeded slow paint adds its delay to each.
  test.setTimeout(60_000 + SPEED_RUNS * Math.min(slowPaintMs(), 10_000));
  launched = await launchApp({ fakeScript: 'timed' });
  const { page } = launched;

  for (let i = 1; i <= SPEED_RUNS; i += 1) {
    const text = `رسالة رقم ${i}`;
    const box = composer(page);
    await expect(box).toBeVisible();
    await box.fill(text);
    await box.press('Enter');
    // The log is virtualized (P1.5-F2): only rows near the view are mounted, so count the rows
    // the list announces (aria-setsize), not the nodes. Each turn is a prompt row and a reply row.
    await expect(userMessages(page).last()).toHaveText(text);
    await expect(logRows(page).last()).toHaveAttribute('aria-setsize', String(2 * i));
    await expect(logRows(page).last().locator('.msg--assistant')).toHaveCount(1);
    await expect(streamingReply(page)).toHaveCount(0);
    await waitForSettledRuns(launched, i);
  }

  // Close first so SQLite has flushed and let go of the file; launched.close() removes the profile.
  await launched.app.close();
  const rows = readRuns(launched.profileDir);

  const measured = overheadsFromRuns(rows);
  const summary = summarize(measured.samples);
  const verdict = evaluateBudget(measured);
  const followUps = rows.slice(1);
  const warmText =
    rows.length > 0 && rows[0]?.warm === 0 && followUps.length > 0 && followUps.every((r) => r.warm === 1)
      ? `run 1 cold, runs 2-${rows.length} warm`
      : `unexpected warm flags: ${rows.map((r) => r.warm ?? 'null').join(',')}`;
  postSummary(
    formatSummaryMarkdown(summary, verdict, {
      platform: `${process.platform} ${process.arch}`,
      slowPaintMs: slowPaintMs(),
      warm: warmText,
    }),
  );
  // Per run, in order, so an outlier can be told apart from a cold first run or a periodic stall.
  postSummary(
    `Per run (first token → paint, ms): ${rows
      .map((r, i) =>
        r.t_first_token === null || r.t_first_paint === null
          ? `#${i + 1} missing`
          : `#${i + 1} ${(r.t_first_paint - r.t_first_token).toFixed(1)} (token at ${r.t_first_token.toFixed(0)})`,
      )
      .join(', ')}\n`,
  );

  // Every message ran in the one thread and finished.
  expect(rows).toHaveLength(SPEED_RUNS);
  expect(new Set(rows.map((r) => r.thread_id)).size).toBe(1);
  expect(rows.map((r) => r.status)).toEqual(Array.from({ length: SPEED_RUNS }, () => 'done'));

  // The first message started the engine; every follow-up reused it.
  expect(rows[0]).toMatchObject({ warm: 0, t_spawn: expect.any(Number) });
  for (const run of followUps) expect(run).toMatchObject({ warm: 1, t_spawn: null });

  // The budget: a regression (or MAJARRA_E2E_SLOW_PAINT_MS) fails here, and so fails the job.
  expect(verdict.reasons).toEqual([]);
  expect(verdict.ok).toBe(true);
});
