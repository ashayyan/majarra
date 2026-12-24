import type { Page } from '@playwright/test';
import type { BridgeChannel } from '../src/bridge';
import { createMockBridge, SAMPLE_BOTS, SAMPLE_THREADS, type MockBridgeOptions } from '../src/mockBridge';

type Answer = (channel: string, payload: Record<string, unknown>) => unknown;

/**
 * The app with the sample library, its book and its folders, and their changes pushed as main pushes
 * them. `answer` may say something else for a call; undefined leaves it to the sample.
 */
export async function sheetsApp(page: Page, answer: Answer = () => undefined, options: MockBridgeOptions = {}) {
  const mock = createMockBridge({ threads: SAMPLE_THREADS.map((t, i) => (i === 0 && SAMPLE_BOTS[1] ? { ...t, botId: SAMPLE_BOTS[1].id } : t)), ...options });
  const calls: { channel: BridgeChannel; payload: Record<string, unknown> }[] = [];
  await page.exposeFunction('sampleInvoke', (channel: BridgeChannel, payload: never) => {
    calls.push({ channel, payload });
    const made = answer(channel, payload);
    return made === undefined ? mock.invoke(channel, payload) : { ok: true, data: made };
  });
  await page.exposeFunction('sampleCopy', (text: string) => mock.copyText(text));
  const push = (payload: unknown) => page.evaluate((what) => (window as unknown as { samplePush: (what: unknown) => void }).samplePush(what), payload);
  mock.onFilesChanged((payload) => void push(payload));
  await page.addInitScript((channels) => {
    const { sampleInvoke: invoke, sampleCopy: copyText } = window as unknown as Record<'sampleInvoke' | 'sampleCopy', (...args: unknown[]) => Promise<unknown>>;
    const listeners = new Set<(payload: unknown) => void>();
    const onFilesChanged = (listener: (payload: unknown) => void) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    };
    Object.assign(window, {
      samplePush: (payload: unknown) => listeners.forEach((l) => l(payload)),
      majarra: { channels, invoke, copyText, onRunEvent: () => () => undefined, onFilesChanged },
    });
  }, [...mock.channels]);
  return { mock, push, sent: (channel: BridgeChannel) => calls.filter((c) => c.channel === channel).map((c) => c.payload) };
}
