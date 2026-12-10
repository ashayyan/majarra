import { _electron as electron, type ElectronApplication, type Page } from '@playwright/test';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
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
/** Test-only approval timeout in ms, honoured by E2E builds only (P1-Q1). */
export const APPROVAL_TIMEOUT_ENV = 'MAJARRA_APPROVAL_TIMEOUT_MS';

export interface LaunchedApp {
  readonly app: ElectronApplication;
  readonly page: Page;
  /** The temporary profile this launch runs on. Removed by close(). */
  readonly profileDir: string;
  close(): Promise<void>;
}

export interface LaunchOptions {
  /** FakeEngine script every run plays (E2E builds only). Never inherited from the shell. */
  readonly fakeScript?: string;
  /** Approval timeout in ms instead of 5 min (E2E builds only). Never inherited from the shell. */
  readonly approvalTimeoutMs?: number;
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
  assertBuilt();
  const env: Record<string, string> = {};
  for (const [key, value] of Object.entries(process.env)) {
    if (value !== undefined && key !== FAKE_SCRIPT_ENV && key !== APPROVAL_TIMEOUT_ENV) env[key] = value;
  }
  if (options.fakeScript !== undefined) env[FAKE_SCRIPT_ENV] = options.fakeScript;
  if (options.approvalTimeoutMs !== undefined) env[APPROVAL_TIMEOUT_ENV] = String(options.approvalTimeoutMs);

  const profileDir = mkdtempSync(path.join(os.tmpdir(), 'majarra-e2e-'));
  let app: ElectronApplication | undefined;
  try {
    app = await electron.launch({
      executablePath: electronPath,
      args: [mainDir, `--user-data-dir=${profileDir}`],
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
        removeProfile(profileDir);
      },
    };
  } catch (error) {
    await app?.close().catch(() => undefined);
    removeProfile(profileDir);
    throw error;
  }
}
