import type { Page } from '@playwright/test';
import type { BridgeChannel } from '../src/bridge';
import en from '../src/i18n/en.json' with { type: 'json' };
import { SAMPLE_GOD_REPORT } from '../src/mock/god';
import { createMockBridge, SAMPLE_BOTS, SAMPLE_THREADS, type MockBridgeOptions } from '../src/mockBridge';
import { openSide } from './side';

const CHAT = SAMPLE_THREADS[0] as (typeof SAMPLE_THREADS)[number];

/** Shaped like a key, and nobody's. */
export const KEY = `ghp_${'a1B2'.repeat(9)}`;

/** God mode at work in the first chat, with three hours to go and two steps set aside. */
export const atWork = () => ({ ...SAMPLE_GOD_REPORT.session, endsAt: new Date(Date.now() + 3 * 3_600_000).toISOString() }) as NonNullable<MockBridgeOptions['godSessions']>[number];

/** The app with a run's steps pushed as main pushes them, and a server beside this PC. */
export async function godApp(page: Page, options: MockBridgeOptions = {}) {
  const mock = createMockBridge({ threads: SAMPLE_THREADS.map((t, i) => (i === 0 && SAMPLE_BOTS[1] ? { ...t, botId: SAMPLE_BOTS[1].id } : t)), ...options });
  await mock.invoke('machine.add', { draft: { name: 'Home server', kind: 'ssh', host: 'home.example.com', port: 22, user: 'deploy', keyFile: null, os: 'linux', workdir: '/srv/app' } });
  const calls: { channel: BridgeChannel; payload: unknown }[] = [];
  await page.exposeFunction('sampleInvoke', (channel: BridgeChannel, payload: never) => {
    calls.push({ channel, payload });
    return mock.invoke(channel, payload);
  });
  mock.onRunEvent((payload) => {
    // A run may outlive the test's page.
    if (!page.isClosed()) void page.evaluate((what) => (window as unknown as { samplePush: (what: unknown) => void }).samplePush(what), payload).catch(() => undefined);
  });
  await page.addInitScript((channels) => {
    const { sampleInvoke: invoke } = window as unknown as Record<'sampleInvoke', (...args: unknown[]) => Promise<unknown>>;
    const listeners = new Set<(payload: unknown) => void>();
    const onRunEvent = (listener: (payload: unknown) => void) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    };
    Object.assign(window, { samplePush: (payload: unknown) => listeners.forEach((l) => l(payload)), majarra: { channels, invoke, onRunEvent } });
  }, [...mock.channels]);
  return { mock, sent: (channel: BridgeChannel) => calls.filter((c) => c.channel === channel).map((c) => c.payload as Record<string, unknown>) };
}

/** The chat God mode is about. */
export async function openChat(page: Page) {
  await page.goto('/');
  await (await openSide(page)).locator('.thread-pick', { hasText: CHAT.title }).click();
  await page.getByRole('heading', { level: 2, name: CHAT.title }).waitFor();
}

/** The report, in the work panel's Plan. */
export async function openReport(page: Page) {
  const panel = page.locator('.panel-switch');
  await panel.waitFor();
  if ((await panel.getAttribute('aria-pressed')) !== 'true') await panel.click();
  const report = page.getByRole('region', { name: en.godReportLive });
  await report.waitFor();
  return report;
}

/** Settings, on the group with the rules and the past sessions. */
export async function openSafety(page: Page) {
  await page.goto('/');
  await (await openSide(page)).getByRole('button', { name: en.settingsTitle, exact: true }).click();
  await page.locator('.settings-screen').waitFor();
  // Where there is no room beside the panel, one button shows the list.
  const groups = page.locator('.settings-screen button[aria-expanded="false"][aria-controls$="-list"]');
  if (await groups.isVisible()) await groups.click();
  await page.getByRole('tab', { name: en.settingsGroupBots, exact: true }).click();
}
