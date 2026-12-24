import type { Page } from '@playwright/test';
import type { BridgeChannel } from '../src/bridge';
import { createMockBridge, SAMPLE_BOTS, SAMPLE_THREADS, type MockBridgeOptions } from '../src/mockBridge';

/** The app with a team at work in its first chat, and what main pushes about it. `bend` answers a channel instead of the mock. */
export async function teamsApp(page: Page, options: MockBridgeOptions = {}, bend: Partial<Record<BridgeChannel, (payload: never) => unknown>> = {}) {
  const threads = SAMPLE_THREADS.map((t, i) => (i === 0 && SAMPLE_BOTS[0] ? { ...t, botId: SAMPLE_BOTS[0].id } : t));
  const mock = createMockBridge({ threads, ...options });
  const calls: { channel: BridgeChannel; payload: unknown }[] = [];
  await page.exposeFunction('sampleInvoke', (channel: BridgeChannel, payload: never) => {
    calls.push({ channel, payload });
    return bend[channel]?.(payload) ?? mock.invoke(channel, payload);
  });
  const push = (payload: unknown) => page.evaluate((what) => (window as unknown as { samplePush: (what: unknown) => void }).samplePush(what), payload);
  mock.onTeamUpdated?.((payload) => void push(payload));
  await page.addInitScript((channels) => {
    const { sampleInvoke } = window as unknown as Record<'sampleInvoke', (...args: unknown[]) => Promise<unknown>>;
    const listeners = new Set<(payload: unknown) => void>();
    Object.assign(window, {
      samplePush: (payload: unknown) => listeners.forEach((l) => l(payload)),
      majarra: {
        channels,
        invoke: sampleInvoke,
        onRunEvent: () => () => undefined,
        onTeamUpdated: (listener: (payload: unknown) => void) => {
          listeners.add(listener);
          return () => listeners.delete(listener);
        },
      },
    });
  }, [...mock.channels]);
  return { mock, push, sent: (channel: BridgeChannel) => calls.filter((c) => c.channel === channel).map((c) => c.payload as Record<string, unknown>) };
}
