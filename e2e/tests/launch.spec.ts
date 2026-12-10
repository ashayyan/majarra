import { _electron as electron, expect, test, type ElectronApplication, type Page } from '@playwright/test';
import { existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const mainDir = path.resolve(here, '..', '..', 'apps', 'desktop', 'main');
// The pinned Electron from apps/desktop/main, not whatever Playwright would resolve.
const electronPath = createRequire(path.join(mainDir, 'package.json'))('electron') as string;

const APP_TITLE = 'مجرة';

interface BridgeLike {
  channels: readonly string[];
  invoke(channel: string, payload: unknown): Promise<unknown>;
}

let app: ElectronApplication;
let page: Page;

test.describe.configure({ mode: 'serial' });

test.beforeAll(async () => {
  if (!existsSync(path.join(mainDir, 'dist', 'main.cjs'))) {
    throw new Error('apps/desktop/main/dist/main.cjs missing: run `pnpm -r --if-present build` first');
  }
  app = await electron.launch({ executablePath: electronPath, args: [mainDir], timeout: 30_000 });
  page = await app.firstWindow();
});

test.afterAll(async () => {
  await app?.close();
});

test('a first window opens and becomes visible', async () => {
  expect(app.windows().length).toBeGreaterThanOrEqual(1);
  // main.ts creates the window hidden and shows it on ready-to-show.
  await expect
    .poll(() => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]?.isVisible() ?? false))
    .toBe(true);
});

test('the window title is set', async () => {
  await expect(page).toHaveTitle(APP_TITLE);
  const title = await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]?.getTitle() ?? '');
  expect(title).toBe(APP_TITLE);
});

test('the page loads from the app origin and is right-to-left', async () => {
  expect(page.url()).toBe('app://majarra/index.html');
  await expect(page.locator('html')).toHaveAttribute('dir', 'rtl');
});

test('app.ping round-trips through the preload bridge', async () => {
  const res = await page.evaluate(async () => {
    const bridge = (window as unknown as { majarra: BridgeLike }).majarra;
    return bridge.invoke('app.ping', { nonce: 'e2e-launch' });
  });
  expect(res).toMatchObject({ ok: true, data: { pong: true, nonce: 'e2e-launch' } });
});

test('the renderer sees only the bridge, not Node', async () => {
  const seen = await page.evaluate(async () => {
    const w = window as unknown as Record<string, unknown> & { majarra: BridgeLike };
    return {
      require: typeof w['require'],
      process: typeof w['process'],
      bridgeKeys: Object.keys(w.majarra).sort(),
      channels: [...w.majarra.channels],
      unknown: await w.majarra.invoke('fs.read', {}),
      badPayload: await w.majarra.invoke('app.ping', { nonce: 'x', extra: true }),
    };
  });
  expect(seen.require).toBe('undefined');
  expect(seen.process).toBe('undefined');
  expect(seen.bridgeKeys).toEqual(['channels', 'invoke', 'onRunEvent']);
  expect(seen.channels).toEqual(['app.ping', 'thread.list', 'thread.create', 'thread.get', 'thread.send']);
  expect(seen.unknown).toMatchObject({ ok: false, error: { code: 'UNKNOWN_CHANNEL' } });
  expect(seen.badPayload).toMatchObject({ ok: false, error: { code: 'INVALID_PAYLOAD' } });
});
