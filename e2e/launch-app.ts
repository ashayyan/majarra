import { _electron as electron, type ElectronApplication, type Page } from '@playwright/test';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// Shared launcher for every Electron spec. Each launch gets a fresh, throw-away profile
// (--user-data-dir), so tests never read or write the real %APPDATA%\majarra: the database
// starts empty every time and theme or thread writes vanish with the folder.

const here = path.dirname(fileURLToPath(import.meta.url));
export const mainDir = path.resolve(here, '..', 'apps', 'desktop', 'main');
export const mainBundle = path.join(mainDir, 'dist', 'main.cjs');
// The pinned Electron from apps/desktop/main, not whatever Playwright would resolve.
const electronPath = createRequire(path.join(mainDir, 'package.json'))('electron') as string;

/** Test-only FakeEngine script selector, honoured by E2E builds only (P1-Q2). */
export const FAKE_SCRIPT_ENV = 'MAJARRA_FAKE_SCRIPT';
/** Test-only stand-in for what is under the pointer and in focus, E2E builds only (P12-Q1). */
export const FAKE_POINT_ENV = 'MAJARRA_FAKE_POINT';

export interface LaunchedApp {
  readonly app: ElectronApplication;
  readonly page: Page;
  /** The temporary profile this launch runs on. Removed by close(). */
  readonly profileDir: string;
  close(): Promise<void>;
}

/** Main's settings file in the profile (apps/desktop/main/src/settings-file.ts). */
export const SETTINGS_FILE_NAME = 'settings.json';

export interface LaunchOptions {
  /** FakeEngine script every run plays (E2E builds only). Never inherited from the shell. */
  readonly fakeScript?: string;
  /**
   * First-run welcome (P5-F2). Default 'done': the profile says it was finished, so specs and the
   * visual baselines open on the shell. 'fresh' saves no onboarding state, as on a new install.
   */
  readonly onboarding?: 'done' | 'fresh';
  /**
   * Launch this packaged exe (e.g. the NSIS-installed Majarra.exe, P0-Q4) instead of the pinned
   * Electron running apps/desktop/main. The packaged app loads its own asar, so no app path is passed.
   */
  readonly executablePath?: string;
  /** P12-Q1: what the ask bar reads under the pointer and in focus (E2E builds only). Never inherited. */
  readonly fakePoint?: { readonly pointer?: unknown; readonly focus?: unknown };
  /** P12-Q1: more keys for main's settings file, such as `askBar`. */
  readonly settings?: Readonly<Record<string, unknown>>;
  /**
   * P7-Q1: run on this profile instead of a fresh one, e.g. one a first launch made and the spec
   * then filled with history. The caller owns it: close() leaves it in place.
   */
  readonly profileDir?: string;
  /** A CommonJS file that runs in main before the app, e.g. to answer the system's own dialogs, which no test can click. */
  readonly before?: string;
}

/** Remove a profile a spec made or kept (Windows may hold the WAL files for a moment). */
export function removeProfileDir(dir: string): void {
  removeProfile(dir);
}

/**
 * Ends the app as a crash does: at once, with nothing said. On Windows Playwright starts Electron
 * under a shell, so the process it knows is that shell: ending it leaves the app running.
 *
 * There Chromium makes the key of the vault at the very first start and writes it up to 10 s later,
 * so the crash waits for that: what was sealed before it cannot be read afterwards.
 */
export async function crashApp(app: ElectronApplication): Promise<void> {
  if (process.platform === 'win32') {
    const file = path.join(await app.evaluate((electron) => electron.app.getPath('userData')), 'Local State');
    for (let waited = 0; !(existsSync(file) && readFileSync(file, 'utf8').includes('"encrypted_key"')); waited += 200) {
      if (waited >= 20_000) throw new Error('Windows did not get the key of the vault within 20 s');
      await new Promise((done) => setTimeout(done, 200));
    }
  }
  const started = app.process();
  const gone = new Promise((resolve) => started.once('exit', resolve));
  const pid = await app.evaluate(() => process.pid);
  process.kill(pid, 'SIGKILL');
  await gone;
}

export function assertBuilt(): void {
  if (!existsSync(mainBundle)) {
    throw new Error('apps/desktop/main/dist/main.cjs missing: run `pnpm -r --if-present build` first');
  }
}

/** True when dist/main.cjs was built with MAJARRA_E2E_BUILD=1 and still carries the selector. */
export function isE2eBuild(): boolean {
  assertBuilt();
  return readFileSync(mainBundle, 'utf8').includes(FAKE_SCRIPT_ENV);
}

function removeProfile(dir: string): void {
  // Windows can hold the SQLite WAL files for a moment after the app exits.
  rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
}

export async function launchApp(options: LaunchOptions = {}): Promise<LaunchedApp> {
  if (options.executablePath === undefined) assertBuilt();
  const env: Record<string, string> = {};
  for (const [key, value] of Object.entries(process.env)) {
    if (value !== undefined && key !== FAKE_SCRIPT_ENV && key !== FAKE_POINT_ENV) env[key] = value;
  }
  if (options.fakeScript !== undefined) env[FAKE_SCRIPT_ENV] = options.fakeScript;
  if (options.fakePoint !== undefined) env[FAKE_POINT_ENV] = JSON.stringify(options.fakePoint);

  const ownProfile = options.profileDir === undefined;
  const profileDir = options.profileDir ?? mkdtempSync(path.join(os.tmpdir(), 'majarra-e2e-'));
  const settingsFile = path.join(profileDir, SETTINGS_FILE_NAME);
  // A profile of an earlier launch keeps what main wrote there.
  const settings: Record<string, unknown> = existsSync(settingsFile) ? (JSON.parse(readFileSync(settingsFile, 'utf8')) as Record<string, unknown>) : {};
  if ((options.onboarding ?? 'done') === 'done') settings.onboarding = { done: true, step: 'meet' };
  Object.assign(settings, options.settings);
  if (Object.keys(settings).length > 0) writeFileSync(settingsFile, JSON.stringify(settings));
  let app: ElectronApplication | undefined;
  try {
    const profileArg = `--user-data-dir=${profileDir}`;
    app = await electron.launch({
      executablePath: options.executablePath ?? electronPath,
      args: [...(options.before === undefined ? [] : ['-r', options.before]), ...(options.executablePath === undefined ? [mainDir] : []), profileArg],
      env,
      timeout: 30_000,
    });
    const page = await app.firstWindow();
    const launched = app;
    return {
      app: launched,
      page,
      profileDir,
      close: async () => {
        await launched.close().catch(() => undefined);
        if (ownProfile) removeProfile(profileDir);
      },
    };
  } catch (error) {
    await app?.close().catch(() => undefined);
    if (ownProfile) removeProfile(profileDir);
    throw error;
  }
}
