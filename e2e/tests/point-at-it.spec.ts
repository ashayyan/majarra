import { expect, test, type ElectronApplication, type Page } from '@playwright/test';
import { isE2eBuild, launchApp, type LaunchedApp } from '../launch-app.js';

// P12-Q1: Point at it, end to end through the real main process, ask bar window, store and
// FakeEngine. An E2E build holds the chords in memory (pressed here through the main process) and
// reads what is "under the pointer" from MAJARRA_FAKE_POINT, so this runs the same on Windows and
// on Linux under xvfb. Everything after the read is the shipped path: main's checks on the app and
// the password field, the chip, the question, the bar's answer and the kill switch.

const CHORD = 'Control+Alt+Space';
const KILL_SWITCH = 'CommandOrControl+Shift+.';
const PLAIN_REPLY = 'Hello! I am a test engine, and this is a short reply.';

// Strings the person sees, from apps/desktop/renderer/src/i18n/en.json.
const EN = {
  askBarLabel: 'Ask Majarra',
  chip: 'What you pointed at',
  done: 'Done',
  factCheck: 'Check the figures',
} as const;

const fixture = (over: Record<string, unknown> = {}) => ({
  app: { exe: 'C:\\Fixtures\\notes.exe', title: 'Q3 notes - Fixture' },
  kind: 'edit',
  name: 'Text editor',
  value: 'everything in the note',
  selection: 'Invoice total 12,400 SAR',
  password: false,
  ...over,
});

const ASK_BAR_SETTINGS = { askBar: { enabled: true, accelerator: CHORD, point: true, pointApps: ['notes.exe', 'keepass.exe'] } };

let launched: LaunchedApp | undefined;

test.beforeEach(() => {
  test.skip(!isE2eBuild(), 'dist/main.cjs is a shipped build; rebuild with MAJARRA_E2E_BUILD=1');
});

test.afterEach(async () => {
  await launched?.close();
  launched = undefined;
});

async function press(app: ElectronApplication, chord: string): Promise<boolean> {
  return app.evaluate((_electron, c) => {
    const hook = (globalThis as unknown as { __majarraE2ePress?: (chord: string) => boolean }).__majarraE2ePress;
    return hook ? hook(c) : false;
  }, chord);
}

/**
 * Press the bar's chord and wait for the bar's window to show its box. Main's window takes the
 * focus as it first shows, which would hide a bar opened before then (the bar closes when it
 * loses the focus), so wait for that first, as a person would only press the chord later.
 */
async function openBar(app: ElectronApplication): Promise<Page> {
  await expect
    .poll(() => app.evaluate(({ BrowserWindow }) => BrowserWindow.getFocusedWindow()?.webContents.getURL() ?? ''), { timeout: 10_000 })
    .not.toBe('');
  const existing = app.windows().find((w) => w.url().includes('#ask-bar'));
  const next = existing ? Promise.resolve(existing) : app.waitForEvent('window', (w) => w.url().includes('#ask-bar'));
  expect(await press(app, CHORD)).toBe(true);
  const bar = await next;
  await expect(bar.getByRole('textbox', { name: EN.askBarLabel })).toBeVisible();
  return bar;
}

interface AppWindow {
  isDestroyed(): boolean;
  isVisible(): boolean;
  readonly webContents: { getURL(): string };
}

async function barVisible(app: ElectronApplication): Promise<boolean> {
  return app.evaluate(({ BrowserWindow }) =>
    BrowserWindow.getAllWindows().some((w: AppWindow) => !w.isDestroyed() && w.webContents.getURL().includes('#ask-bar') && w.isVisible()),
  );
}

test('the hotkey opens the bar with what the pointer is on, and the bar answers', async () => {
  launched = await launchApp({ fakeScript: 'plain', fakePoint: { pointer: fixture() }, settings: ASK_BAR_SETTINGS });
  const bar = await openBar(launched.app);

  const chip = bar.getByRole('group', { name: EN.chip });
  await expect(chip).toContainText('notes');
  await expect(chip).toContainText('Invoice total 12,400 SAR');
  await expect(bar.getByRole('button', { name: EN.factCheck })).toBeVisible();

  await bar.getByRole('textbox', { name: EN.askBarLabel }).fill('Is this right?');
  await bar.keyboard.press('Enter');
  await expect(bar.locator('.ask-bar-answer-text')).toHaveText(PLAIN_REPLY);
  await expect(bar.getByRole('status')).toHaveText(EN.done);

  // The chat it started is a real chat in Majarra, with the item quoted under the question.
  const stored = await launched.page.evaluate(async () => {
    const api = (window as unknown as { majarra: { invoke: (c: string, p: unknown) => Promise<unknown> } }).majarra;
    const list = (await api.invoke('thread.list', {})) as { ok: boolean; data: { id: string }[] };
    const first = list.data[0];
    if (!first) return null;
    const got = (await api.invoke('thread.get', { threadId: first.id })) as { data: { messages: { role: string; text: string }[] } };
    return got.data.messages.map(({ role, text }) => ({ role, text }));
  });
  expect(stored?.[0]?.role).toBe('user');
  expect(stored?.[0]?.text).toContain('Is this right?');
  expect(stored?.[1]).toEqual({ role: 'assistant', text: PLAIN_REPLY });
});

test('a password field gives an empty chip', async () => {
  launched = await launchApp({
    fakeScript: 'plain',
    fakePoint: { pointer: fixture({ password: true, value: 'hunter2', selection: '' }), focus: fixture() },
    settings: ASK_BAR_SETTINGS,
  });
  const bar = await openBar(launched.app);
  await expect(bar.getByRole('group', { name: EN.chip })).toHaveCount(0);
  await expect(bar.locator('body')).not.toContainText('hunter2');
});

test('a password manager gives an empty chip, even when it was allowed', async () => {
  launched = await launchApp({
    fakeScript: 'plain',
    fakePoint: { pointer: fixture({ app: { exe: 'C:\\Program Files\\KeePass\\KeePass.exe', title: 'Database - KeePass' } }) },
    settings: ASK_BAR_SETTINGS,
  });
  const bar = await openBar(launched.app);
  await expect(bar.getByRole('group', { name: EN.chip })).toHaveCount(0);
  await expect(bar.locator('body')).not.toContainText('Invoice total');
});

test('the kill switch closes the bar', async () => {
  launched = await launchApp({ fakeScript: 'plain', fakePoint: { pointer: fixture() }, settings: ASK_BAR_SETTINGS });
  await openBar(launched.app);
  await expect.poll(() => barVisible(launched?.app as ElectronApplication)).toBe(true);
  expect(await press(launched.app, KILL_SWITCH)).toBe(true);
  await expect.poll(() => barVisible(launched?.app as ElectronApplication)).toBe(false);
});
