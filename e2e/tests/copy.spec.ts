import { expect, test, type ElectronApplication, type Page } from '@playwright/test';
import { launchApp, type LaunchedApp } from '../launch-app.js';
import { say } from '../team.js';

// Copy buttons (PR #34 preload, renderer switch): the session denies every permission, so
// navigator.clipboard always fails in Electron. Copy must go window.majarra.copyText -> main ->
// the system clipboard. These tests read the real clipboard back from main.

const SIGN_IN_COMMAND = 'claude';
const SENTINEL = 'majarra-e2e-clipboard-sentinel';
/** MAX_CLIPBOARD_TEXT in packages/shared/src/channels.ts. */
const LONGEST = 1_000_000;

interface CopyBridge {
  copyText(text: string): Promise<boolean>;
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

const readClipboard = () => app.evaluate(({ clipboard }) => clipboard.readText());
const seedClipboard = (text: string) => app.evaluate(({ clipboard }, t) => clipboard.writeText(t), text);
const copyFromPage = (text: string) =>
  page.evaluate((t) => (window as unknown as { majarra: CopyBridge }).majarra.copyText(t), text);

test('window.majarra.copyText writes plain text to the system clipboard', async () => {
  await seedClipboard(SENTINEL);
  expect(await copyFromPage('claude update')).toBe(true);
  expect(await readClipboard()).toBe('claude update');
});

test('copyText copies a text as long as the limit whole', async () => {
  expect(await copyFromPage('x'.repeat(LONGEST))).toBe(true);
  expect((await readClipboard()).length).toBe(LONGEST);
});

test('copyText answers false for empty or over-long text and leaves the clipboard alone', async () => {
  await seedClipboard(SENTINEL);
  expect(await copyFromPage('')).toBe(false);
  expect(await copyFromPage('x'.repeat(LONGEST + 1))).toBe(false);
  expect(await readClipboard()).toBe(SENTINEL);
});

test('the Copy button on the sign-in card copies the command and says so', async () => {
  // Pin engine.detect to signed_out for this launch only, so the card shows a Copy button
  // whether or not the runner has Claude Code installed.
  await app.evaluate(({ ipcMain }) => {
    ipcMain.removeHandler('engine.detect');
    ipcMain.handle('engine.detect', async () => ({ ok: true, data: { state: 'signed_out', version: '2.1.0' } }));
    // With no window to open for the sign-in, the card shows the command to type by hand.
    ipcMain.removeHandler('accounts.signIn');
    ipcMain.handle('accounts.signIn', async () => ({ ok: true, data: { opened: false, problem: 'no_terminal' } }));
  });
  await page.reload();
  await expect(page.getByTestId('engine-gate')).toHaveAttribute('aria-busy', 'false');
  await seedClipboard(SENTINEL);

  const card = page.getByTestId('engine-gate');
  await card.getByRole('button', { name: say('accSignIn') }).click();
  await expect(card.locator('code', { hasText: SIGN_IN_COMMAND }).first()).toBeVisible();
  await card.getByRole('button', { name: say('engineCopy') }).click();

  await expect(card.getByRole('status').filter({ hasText: say('engineCopied') })).toBeVisible();
  await expect.poll(readClipboard).toBe(SIGN_IN_COMMAND);
  await expect(card.getByText(say('engineCopyFailed'))).toHaveCount(0);
});
