import { expect, test, type ElectronApplication, type Page } from '@playwright/test';
import { existsSync, realpathSync } from 'node:fs';
import path from 'node:path';
import { launchApp, type LaunchedApp } from '../launch-app.js';

const APP_TITLE = 'مجرة';

interface BridgeLike {
  channels: readonly string[];
  invoke(channel: string, payload: unknown): Promise<unknown>;
}

let launched: LaunchedApp;
let app: ElectronApplication;
let page: Page;

test.describe.configure({ mode: 'serial' });

test.beforeAll(async () => {
  launched = await launchApp();
  ({ app, page } = launched);
});

test.afterAll(async () => {
  await launched?.close();
});

test('the app runs on the temporary profile, not the real one', async () => {
  const userData = await app.evaluate(({ app: electronApp }) => electronApp.getPath('userData'));
  // realpath on both sides: Windows runners hand out 8.3 short temp paths (RUNNER~1).
  expect(realpathSync.native(userData)).toBe(realpathSync.native(launched.profileDir));
  await expect.poll(() => existsSync(path.join(launched.profileDir, 'majarra.db'))).toBe(true);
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
  expect(seen.bridgeKeys).toEqual(['channels', 'copyText', 'invoke', 'onRunEvent', 'onThreadUpdated', 'onUsageUpdated']);
  expect(seen.channels).toEqual([
    'app.ping',
    'engine.detect',
    'thread.list',
    'thread.create',
    'thread.get',
    'thread.send',
    'approval.decide',
    'settings.getLocale',
    'settings.setLocale',
    'run.reportPaint',
    'engine.prewarm',
    'approval.listPending',
    'run.stopAll',
    'run.cancel',
    'tool.get',
    'secret.put',
    'secret.delete',
    'secret.list',
    'secret.has',
    'usage.today',
    'usage.runs',
    'usage.daily',
    'memory.list',
    'memory.add',
    'memory.update',
    'memory.forget',
    'bot.list',
    'bot.get',
    'bot.create',
    'bot.update',
    'bot.delete',
    'room.list',
    'room.get',
    'room.create',
    'room.update',
    'room.delete',
  ]);
  expect(seen.unknown).toMatchObject({ ok: false, error: { code: 'UNKNOWN_CHANNEL' } });
  expect(seen.badPayload).toMatchObject({ ok: false, error: { code: 'INVALID_PAYLOAD' } });
});
