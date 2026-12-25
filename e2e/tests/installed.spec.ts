import { expect, test, type ElectronApplication, type Page } from '@playwright/test';
import { copyFileSync, mkdirSync, readFileSync, realpathSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { APP_TITLE, EXPECTED_BRIDGE_KEYS, EXPECTED_CHANNELS } from '../bridge-contract.js';
import { call } from '../call.js';
import { converse, replyText } from '../converse.js';
import { FAKE_SCRIPT_ENV, launchApp, type LaunchedApp } from '../launch-app.js';
import { cellsOf } from '../xlsx.js';

// P0-Q4: the P0-Q2 smoke against the app the NSIS installer put on disk, not the built main.
// CI (package job) installs per-user, points MAJARRA_INSTALLED_EXE at
// %LOCALAPPDATA%\Programs\majarra\Majarra.exe and runs this file alone; everywhere else it is skipped.
// P12-P2: the Linux package job points it at the app inside the extracted AppImage.
// P12-P1: the macOS package job points it at Majarra.app/Contents/MacOS/Majarra in the unpacked build.
// The app runs on a throw-away profile (--user-data-dir, via launchApp) so it never touches %APPDATA%\majarra.

const INSTALLED_EXE_ENV = 'MAJARRA_INSTALLED_EXE';
const installedExe = process.env[INSTALLED_EXE_ENV] ?? '';

// AC12 asks for a window in under 5 s from the installed app. Recorded here, not yet gated (P5-Q1).
const WINDOW_READY_BUDGET_MS = 5_000;

/** Same markers as .github/scripts/check-shipped-bundle.mjs: test-only code a shipped bundle must not carry. */
const TEST_ONLY_MARKERS = [FAKE_SCRIPT_ENV, 'MAJARRA_E2E_SLOW_PAINT_MS', 'createE2ePaintDelay', 'createE2eEngine'];

/** Where the packaged app keeps app.asar and the renderer: next to the exe, or Contents/Resources in a macOS bundle. */
function resourcesDir(exe: string): string {
  const marker = `.app${path.sep}Contents${path.sep}MacOS${path.sep}`;
  const at = exe.indexOf(marker);
  if (at === -1) return path.join(path.dirname(exe), 'resources');
  return path.join(exe.slice(0, at + '.app'.length), 'Contents', 'Resources');
}

/** Read one file out of an asar archive (header layout as in .github/scripts/check-fuses.cjs). */
function readAsarFile(asarPath: string, file: string): string {
  const buf = readFileSync(asarPath);
  const headerSize = buf.readUInt32LE(12);
  const dataStart = 8 + buf.readUInt32LE(4);
  interface Entry {
    files?: Record<string, Entry>;
    offset?: string;
    size?: number;
    unpacked?: boolean;
  }
  let node = JSON.parse(buf.subarray(16, 16 + headerSize).toString('utf8')) as Entry;
  for (const part of file.split('/')) {
    const next = node.files?.[part];
    if (!next) throw new Error(`${file} not in ${asarPath}`);
    node = next;
  }
  if (node.unpacked || node.offset === undefined || node.size === undefined) {
    throw new Error(`${file} is not packed inside ${asarPath}`);
  }
  const start = dataStart + Number(node.offset);
  return buf.subarray(start, start + node.size).toString('utf8');
}

test.describe('installed app (NSIS, per-user)', () => {
  test.describe.configure({ mode: 'serial' });
  test.skip(installedExe === '', `${INSTALLED_EXE_ENV} is not set: no installed Majarra.exe to drive (P0-Q4 runs in CI's package job)`);

  let launched: LaunchedApp | undefined;
  let app: ElectronApplication;
  let page: Page;
  let windowReadyMs = 0;

  test.beforeAll(async () => {
    if (installedExe === '') return;
    const started = Date.now();
    // The test-only FakeEngine selector is set on purpose: the shipped build must ignore it.
    launched = await launchApp({ executablePath: installedExe, fakeScript: 'error' });
    ({ app, page } = launched);
    await expect
      .poll(() => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]?.isVisible() ?? false))
      .toBe(true);
    windowReadyMs = Date.now() - started;
  });

  test.afterEach(async () => {
    const testInfo = test.info();
    if (testInfo.status === testInfo.expectedStatus || !launched) return;
    const shot = testInfo.outputPath('installed-window.png');
    await page.screenshot({ path: shot }).catch(() => undefined);
    await testInfo.attach('installed-window', { path: shot, contentType: 'image/png' }).catch(() => undefined);
  });

  test.afterAll(async () => {
    await launched?.close();
  });

  test('the installed, packaged exe runs its own asar on the temporary profile', async () => {
    const seen = await app.evaluate(({ app: electronApp }) => ({
      isPackaged: electronApp.isPackaged,
      exe: process.execPath,
      appPath: electronApp.getAppPath(),
      userData: electronApp.getPath('userData'),
    }));
    expect(seen.isPackaged).toBe(true);
    expect(realpathSync.native(seen.exe)).toBe(realpathSync.native(installedExe));
    expect(realpathSync.native(seen.appPath)).toBe(
      path.join(resourcesDir(realpathSync.native(installedExe)), 'app.asar'),
    );
    // realpath on both sides: Windows runners hand out 8.3 short temp paths (RUNNER~1).
    expect(realpathSync.native(seen.userData)).toBe(realpathSync.native(launched?.profileDir ?? ''));
  });

  test('a window opens, titled, from the app origin, left to right, with the wordmark', async () => {
    test.info().annotations.push({ type: 'window ready (ms)', description: String(windowReadyMs) });
    process.stdout.write(
      `[P0-Q4] installed app window visible after ${windowReadyMs} ms (AC12 budget ${WINDOW_READY_BUDGET_MS} ms)\n`,
    );
    await expect(page).toHaveTitle(APP_TITLE);
    expect(page.url()).toBe('app://majarra/index.html');
    await expect(page.locator('html')).toHaveAttribute('dir', 'ltr');
    await expect(page.locator('.side-brand .wordmark')).toBeVisible();
    await expect(page.locator('.side-brand .wordmark')).toHaveText('Majarra');
  });

  test('the preload bridge exposes exactly the expected keys and channels, and no Node', async () => {
    const seen = await page.evaluate(async () => {
      const w = window as unknown as Record<string, unknown> & {
        majarra: { channels: readonly string[]; invoke(channel: string, payload: unknown): Promise<unknown> };
      };
      return {
        require: typeof w['require'],
        process: typeof w['process'],
        bridgeKeys: Object.keys(w.majarra).sort(),
        channels: [...w.majarra.channels],
        ping: await w.majarra.invoke('app.ping', { nonce: 'p0-q4' }),
        unknown: await w.majarra.invoke('fs.read', {}),
      };
    });
    expect(seen.require).toBe('undefined');
    expect(seen.process).toBe('undefined');
    expect(seen.bridgeKeys).toEqual(EXPECTED_BRIDGE_KEYS);
    expect(seen.channels).toEqual(EXPECTED_CHANNELS);
    expect(seen.ping).toMatchObject({ ok: true, data: { pong: true, nonce: 'p0-q4' } });
    expect(seen.unknown).toMatchObject({ ok: false, error: { code: 'UNKNOWN_CHANNEL' } });
  });

  test('the installed bundle carries no test-only hooks and ignores MAJARRA_FAKE_SCRIPT', async () => {
    const asar = path.join(resourcesDir(installedExe), 'app.asar');
    const mainBundle = readAsarFile(asar, 'dist/main.cjs');
    expect(TEST_ONLY_MARKERS.filter((marker) => mainBundle.includes(marker))).toEqual([]);

    // Launched with MAJARRA_FAKE_SCRIPT=error. A shipped build runs the user's own Claude Code; CI has
    // none, so the run ends in a clean engine error, but never in the scripted RATE_LIMITED one.
    const { events } = await converse(page, 'Hello, how are you?');
    expect(events.length).toBeGreaterThan(0);
    expect(['result', 'error']).toContain(events.at(-1)?.type);
    expect(events.at(-1)?.code).not.toBe('RATE_LIMITED');
    expect(replyText(events)).not.toContain('One moment…');
    expect(replyText(events)).not.toContain('test engine');
  });

  test('a spreadsheet opens, counts again and is saved: its worker and calculator run from the asar', async () => {
    const workspace = path.join(launched?.profileDir ?? '', 'workspace');
    const file = path.join(workspace, 'costs.xlsx');
    mkdirSync(workspace, { recursive: true });
    copyFileSync(fileURLToPath(new URL('../../packages/core/test/fixtures/sheets/openpyxl.xlsx', import.meta.url)), file);
    const opened = await call<{ file: { book: { token: string } } }>(page, 'fileView.open', { root: 'work', path: 'costs.xlsx' });
    const { token } = opened.file.book;
    await call(page, 'sheets.edit', { token, base: 0, ops: [{ op: 'set', sheet: 'Costs 2026', cells: [{ at: 'B2', v: 20 }] }] });
    expect(await call(page, 'sheets.save', { token })).toMatchObject({ ok: true });
    expect(cellsOf(file)).toMatchObject({ A2: 'Oak', B2: 20, C2: 4, D2: 80 });
  });

  test('the file search of a bot on an API key runs from the asar', async () => {
    const folder = path.join(launched?.profileDir ?? '', 'workspace');
    const reply = await app.evaluate(({ app: electronApp }, job) => {
      const { Worker } = process.getBuiltinModule('node:worker_threads');
      return new Promise((resolve, reject) => {
        const worker = new Worker(`${electronApp.getAppPath()}/dist/search-worker.cjs`, { workerData: job });
        worker.once('error', reject);
        worker.once('message', (message) => {
          resolve(message);
          void worker.terminate();
        });
      });
    }, { folder, names: null, glob: '*.xlsx', without: [], fileBytesMax: 1_000_000, linesMax: 10 });
    expect(reply).toEqual({ kind: 'names', names: ['costs.xlsx'], cut: false });
  });

  test('the app quits cleanly', async () => {
    const proc = app.process();
    const exited =
      proc.exitCode !== null
        ? Promise.resolve(proc.exitCode)
        : new Promise<number | null>((resolve) => proc.once('exit', (code) => resolve(code)));
    await app.close();
    expect(await exited).toBe(0);
  });
});
