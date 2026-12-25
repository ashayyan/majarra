import { expect, test, type Page } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import { appendFileSync, existsSync, mkdtempSync, readFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { isE2eBuild, launchApp, removeProfileDir, type LaunchedApp } from '../launch-app.js';
import { evaluatePerf, formatPerfMarkdown, perfFailures } from '../perf-budget.js';
import { formatMs, summarize } from '../speed-budget.js';
import { say } from '../team.js';

// P7-Q1: UI performance budget in CI (Windows and Ubuntu), docs/research/speed-pass-2026-12-17.md.
//
// One profile with real history: a first launch makes the database, the spec then writes 10,010
// messages into it (a chat of 1,000, a short chat, and 30 older chats of 300) and launches again
// on the FakeEngine `stream` script. Measured in the renderer, on its own clock, to the frame:
//   - cold start: main's process start to the shell's first paint (performance.timeOrigin of both);
//   - thread switch: click on a chat in the sidebar to its newest message painted, 1,000 and 10 messages;
//   - three chats streaming at once: every frame's time, and the time from each key typed in the
//     message box to the frame that shows it;
//   - Settings and Connected apps: click in the sidebar to the screen's title painted, first open included.
// The numbers go to the GitHub job summary before the budget is asserted (perf-budget.ts).
//
// Proving the guard: with MAJARRA_E2E_PERF_JANK_MS=<ms> (CI: run the workflow by hand with the
// perf_jank_ms input) the spec itself makes every frame of the renderer busy for that long while it
// measures, as a regression would, and the budget must fail. Nothing in the app changes for it.

const DB_FILE_NAME = 'majarra.db';
const LONG = { title: 'Long chat to measure', messages: 1_000, marker: 'Last message of the long chat' } as const;
const SHORT = { title: 'Short chat to measure', messages: 10, marker: 'Last message of the short chat' } as const;
const FILLER_THREADS = 30;
const FILLER_MESSAGES = 300;
const SWITCH_ROUNDS = 6;
const UI = {
  promptLabel: say('chatPromptLabel'),
  newChat: say('chatNew'),
  home: say('galaxyHomeTitle'),
  settings: say('settingsTitle'),
  connections: say('connTitle'),
} as const;

const ASSISTANT_TEXT = [
  'A saved reply from an earlier chat, with **bold text** and a list:',
  '',
  '- First item',
  '- Second item',
  '',
  '```ts',
  'const answer = 42;',
  '```',
].join('\n');

const JANK_ENV = 'MAJARRA_E2E_PERF_JANK_MS';

function jankMs(): number {
  const raw = process.env[JANK_ENV]?.trim() ?? '';
  return /^\d{1,4}$/.test(raw) ? Number(raw) : 0;
}

/** The guard check: keep the renderer busy for `ms` in every frame from now on. */
function addJank(page: Page, ms: number): Promise<void> {
  return page.evaluate((ms) => {
    const busy = () => {
      const until = performance.now() + ms;
      while (performance.now() < until) {
        // Spin: a stand-in for a render that got slow.
      }
      requestAnimationFrame(busy);
    };
    requestAnimationFrame(busy);
  }, ms);
}

let profileDir: string | undefined;
let launched: LaunchedApp | undefined;

test.beforeEach(() => {
  test.skip(!isE2eBuild(), 'dist/main.cjs is a shipped build; rebuild with MAJARRA_E2E_BUILD=1');
});

test.afterEach(async () => {
  await launched?.close();
  launched = undefined;
  if (profileDir) removeProfileDir(profileDir);
  profileDir = undefined;
});

function seed(dir: string): void {
  // Windows can hold the file for a moment after the first launch closed; wait for it.
  const db = new DatabaseSync(path.join(dir, DB_FILE_NAME), { timeout: 10_000 });
  try {
    const thread = db.prepare('INSERT INTO thread (id, title, created_at, updated_at) VALUES (?, ?, ?, ?)');
    const message = db.prepare('INSERT INTO message (id, thread_id, role, text, created_at) VALUES (?, ?, ?, ?, ?)');
    const base = Date.parse('2026-11-01T08:00:00.000Z');
    const at = (minutes: number) => new Date(base + minutes * 60_000).toISOString();
    // Ids are UUIDs, as main makes them (thread.get checks the shape).
    const fill = (title: string, count: number, startMinute: number, marker: string) => {
      const id = randomUUID();
      thread.run(id, title, at(startMinute), at(startMinute + count));
      for (let i = 0; i < count; i += 1) {
        const role = i % 2 === 0 ? 'user' : 'assistant';
        const text = i === count - 1 ? marker : role === 'user' ? `Question ${i + 1}: how should I order this work?` : ASSISTANT_TEXT;
        message.run(randomUUID(), id, role, text, at(startMinute + i));
      }
    };
    db.exec('BEGIN');
    for (let n = 0; n < FILLER_THREADS; n += 1) fill(`Old chat ${n + 1}`, FILLER_MESSAGES, n * 400, `End ${n + 1}`);
    fill(LONG.title, LONG.messages, 20_000, LONG.marker);
    fill(SHORT.title, SHORT.messages, 22_000, SHORT.marker);
    db.exec('COMMIT');
  } finally {
    db.close();
  }
}

/** ms from main's process start to the shell's first paint in the renderer. */
async function coldStart(app: LaunchedApp): Promise<number> {
  const mainOrigin = await app.app.evaluate(() => performance.timeOrigin);
  await expect(app.page.locator('.shell')).toBeVisible();
  const painted = await app.page.evaluate(async () => {
    const mark = () => performance.getEntriesByName('majarra-shell-painted')[0] ?? performance.getEntriesByName('first-contentful-paint')[0];
    for (let i = 0; i < 100 && !mark(); i += 1) await new Promise((r) => setTimeout(r, 50));
    const entry = mark();
    return entry ? performance.timeOrigin + entry.startTime : Number.NaN;
  });
  return painted - mainOrigin;
}

/** Click the chat with `title` in the sidebar; ms until `marker` is in the chat log and painted. */
function switchTo(page: Page, title: string, marker: string): Promise<number> {
  return page.evaluate(
    async ({ title, marker }) => {
      const pick = [...document.querySelectorAll<HTMLButtonElement>('.thread-pick')].find((b) => b.textContent?.includes(title));
      if (!pick) throw new Error(`no chat titled ${title} in the sidebar`);
      const start = performance.now();
      pick.click();
      const shown = () =>
        [...document.querySelectorAll('.chat-log .msg')].some((m) => m.textContent?.includes(marker)) &&
        document.querySelector('.thread-pick[aria-current="true"]')?.textContent?.includes(title) === true;
      await new Promise<void>((resolve, reject) => {
        const tick = () => {
          if (shown()) resolve();
          else if (performance.now() - start > 10_000) reject(new Error(`${title} did not show its newest message`));
          else requestAnimationFrame(tick);
        };
        tick();
      });
      await new Promise((r) => requestAnimationFrame(() => setTimeout(r, 0)));
      return performance.now() - start;
    },
    { title, marker },
  );
}

/** Click a place at the sidebar's foot; ms until the screen's title is painted. */
function openPlace(page: Page, name: string): Promise<number> {
  return page.evaluate(async (name) => {
    const find = () => [...document.querySelectorAll<HTMLButtonElement>('.side-foot button')].find((b) => b.textContent?.trim() === name);
    // Under More where the window is too short for its row: the menu opens before the clock starts.
    if (!find()) {
      document.querySelector<HTMLButtonElement>('.side-more')?.click();
      await new Promise((r) => requestAnimationFrame(() => setTimeout(r, 0)));
    }
    const place = find();
    if (!place) throw new Error(`no ${name} in the sidebar`);
    const start = performance.now();
    place.click();
    await new Promise<void>((resolve, reject) => {
      const tick = () => {
        if ([...document.querySelectorAll('.view-head h2')].some((h) => h.textContent?.trim() === name)) resolve();
        else if (performance.now() - start > 10_000) reject(new Error(`${name} did not open`));
        else requestAnimationFrame(tick);
      };
      tick();
    });
    await new Promise((r) => requestAnimationFrame(() => setTimeout(r, 0)));
    return performance.now() - start;
  }, name);
}

/** Start recording every frame's time and each typed key's time to its paint, in the renderer. */
function startRecorder(page: Page): Promise<void> {
  return page.evaluate(() => {
    const w = window as unknown as { __perf: { frames: number[]; typing: number[]; stop: boolean } };
    w.__perf = { frames: [], typing: [], stop: false };
    let last = performance.now();
    const frame = (now: number) => {
      w.__perf.frames.push(now - last);
      last = now;
      if (!w.__perf.stop) requestAnimationFrame(frame);
    };
    requestAnimationFrame((now) => {
      last = now;
      requestAnimationFrame(frame);
    });
    document.addEventListener(
      'input',
      (event) => {
        const typed = event.timeStamp;
        requestAnimationFrame(() => setTimeout(() => w.__perf.typing.push(performance.now() - typed), 0));
      },
      true,
    );
  });
}

function stopRecorder(page: Page): Promise<{ frames: number[]; typing: number[] }> {
  return page.evaluate(() => {
    const w = window as unknown as { __perf: { frames: number[]; typing: number[]; stop: boolean } };
    w.__perf.stop = true;
    return { frames: w.__perf.frames, typing: w.__perf.typing };
  });
}

/** Main's own startup marks (ms from its process start), from the `startup-timing` line of its log. */
async function mainMarks(app: LaunchedApp): Promise<string> {
  const logs = await app.app.evaluate(({ app: electronApp }) => electronApp.getPath('logs'));
  const file = path.join(logs, 'main.log');
  for (let i = 0; i < 50; i += 1) {
    const line = existsSync(file)
      ? readFileSync(file, 'utf8')
          .split('\n')
          .reverse()
          .find((l) => l.includes('"startup-timing"'))
      : undefined;
    if (line) {
      return Object.entries(JSON.parse(line) as Record<string, unknown>)
        .filter(([k]) => k !== 'ts' && k !== 'event')
        .map(([k, v]) => `${k} ${String(v)} ms`)
        .join(', ');
    }
    await new Promise((r) => setTimeout(r, 100));
  }
  return 'not logged';
}

function postSummary(markdown: string): void {
  process.stdout.write(`${markdown}\n`);
  const file = process.env['GITHUB_STEP_SUMMARY'];
  if (file) appendFileSync(file, `${markdown}\n`);
}

test('perf (P7-Q1): start, thread switch, three streams, typing and screens stay within the UI budget', async () => {
  test.setTimeout(180_000);
  profileDir = mkdtempSync(path.join(os.tmpdir(), 'majarra-perf-'));

  // A first launch makes and migrates the database; its start is reported, not budgeted.
  launched = await launchApp({ profileDir });
  const firstRunMs = await coldStart(launched);
  await launched.close();
  seed(profileDir);

  launched = await launchApp({ profileDir, fakeScript: 'stream' });
  const { page } = launched;
  const coldStartMs = await coldStart(launched);
  const marks = await mainMarks(launched);
  // The same wide window on every runner: Windows' smaller screen opens the window under 1100 px,
  // where the shell lays out another way, and the numbers would not compare.
  await page.setViewportSize({ width: 1280, height: 800 });
  await expect(page.locator('.shell.shell--wide')).toBeVisible();

  if (jankMs() > 0) await addJank(page, jankMs());

  // Thread switch, both ways, after one warm-up round.
  await expect(page.locator('.thread-pick', { hasText: LONG.title })).toBeVisible();
  await switchTo(page, LONG.title, LONG.marker);
  await switchTo(page, SHORT.title, SHORT.marker);
  const threadSwitchMs: number[] = [];
  for (let i = 0; i < SWITCH_ROUNDS; i += 1) {
    threadSwitchMs.push(await switchTo(page, LONG.title, LONG.marker));
    threadSwitchMs.push(await switchTo(page, SHORT.title, SHORT.marker));
  }

  // Settings and Connected apps: first opens included, since that is when a screen loads.
  const screenOpenMs: number[] = [];
  for (let i = 0; i < 3; i += 1) {
    screenOpenMs.push(await openPlace(page, UI.settings));
    screenOpenMs.push(await openPlace(page, UI.connections));
  }

  // Three new chats, each sent a prompt; all three stream at once while one is on screen.
  const composer = page.getByRole('textbox', { name: UI.promptLabel, exact: true });
  for (let i = 1; i <= 3; i += 1) {
    await page.getByRole('button', { name: UI.newChat, exact: true }).first().click();
    // `fill` presses no key, so it could still write in the chat that is fading out.
    await expect(page.getByRole('heading', { name: UI.home, exact: true })).toBeVisible();
    await composer.fill(`Write a long reply, number ${i}`);
    await composer.press('Enter');
    await expect(page.locator('.chat-log .msg--assistant[aria-busy="true"]')).toHaveCount(1);
  }
  await startRecorder(page);
  // Type into the message box while it streams; Enter is never pressed, so nothing is sent.
  await composer.click();
  await page.keyboard.type('A note typed while streaming, never sent', { delay: 40 });
  await expect(page.locator('.chat-log .msg--assistant[aria-busy="true"]')).toHaveCount(0, { timeout: 20_000 });
  const recorded = await stopRecorder(page);
  // The first frame after the recorder starts can carry Playwright's own work; drop it.
  const streamFramesMs = recorded.frames.slice(1);

  const lines = evaluatePerf({ coldStartMs, threadSwitchMs, streamFramesMs, typingMs: recorded.typing, screenOpenMs });
  postSummary(formatPerfMarkdown(lines, `${process.platform} ${process.arch}`));
  if (jankMs() > 0) postSummary(`Seeded jank: ${JANK_ENV}=${jankMs()} (this run is expected to fail).\n`);
  const detail = (name: string, s: readonly number[]) => {
    const x = summarize(s);
    return `${name}: n=${x.count} p50 ${formatMs(x.p50)} p95 ${formatMs(x.p95)} max ${formatMs(x.max)}`;
  };
  postSummary(
    [
      `First run (empty profile, migrations): ${formatMs(firstRunMs)}; with 10,010 messages: ${formatMs(coldStartMs)}`,
      `Main's marks on that start: ${marks}`,
      detail('Thread switch', threadSwitchMs),
      detail('Frames while streaming', streamFramesMs),
      detail('Typing', recorded.typing),
      `Screen opens (ms, in order): ${screenOpenMs.map((n) => n.toFixed(0)).join(', ')}`,
      '',
    ].join('\n'),
  );

  expect(perfFailures(lines)).toEqual([]);
});
