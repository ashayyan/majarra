import type { Page } from '@playwright/test';
import type { BridgeChannel } from '../src/bridge';
import { createMockBridge, SAMPLE_BOTS, SAMPLE_THREADS } from '../src/mockBridge';
import { openSide } from './side';

/** Opens the chat with the visuals in it. */
export async function openVisuals(page: Page): Promise<void> {
  await page.goto('/');
  const nav = await openSide(page);
  await nav.locator('.thread-pick', { hasText: SAMPLE_THREADS[0]?.title ?? '' }).click();
  await page.locator('.viz-view').first().waitFor();
}

const fence = (lang: string, body: unknown) => `\`\`\`${lang}\n${typeof body === 'string' ? body : JSON.stringify(body)}\n\`\`\``;

/** A reply with each visual a bot can draw. */
export const VISUALS = [
  'Here is how the shop did this autumn.',
  fence('majarra-chart', {
    type: 'bar',
    title: 'Revenue',
    xLabel: 'Month',
    yLabel: 'US dollars',
    labels: ['Aug', 'Sep', 'Oct', 'Nov', 'Dec'],
    series: [{ name: 'Online', data: [8200, 9200, 10400, 12800, 15100] }, { name: 'In the shop', data: [5100, 4800, 5000, 5600, 7300] }],
  }),
  'And how a return goes:',
  fence('mermaid', 'flowchart TD\n  ask[Customer asks] --> ok{In 30 days?}\n  ok -->|Yes| label[Send a label]\n  ok -->|No| offer(Offer a voucher)\n  label --> back[(Back in stock)]'),
  '| City | Orders |\n|---|---:|\n| **Jeddah** | 118 |\n| Riyadh | 96 |\n| Abha | 41 |',
  fence('majarra-dashboard', {
    title: 'This week',
    kpis: [{ label: 'Orders', value: '318', change: '+12%' }, { label: 'Returns', value: '9', change: '-3%' }, { label: 'New customers', value: '74' }],
    charts: [
      { type: 'line', title: 'Orders by day', labels: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri'], series: [{ name: 'Orders', data: [41, 52, 60, 58, 73] }] },
      { type: 'pie', title: 'Where they come from', labels: ['Search', 'Mail', 'Friends'], series: [{ name: 'Share', data: [52, 31, 17] }] },
    ],
  }),
].join('\n\n');

/** The app with the sample board, a chat full of visuals, and a board's changes pushed as main pushes them. */
export async function boardsApp(page: Page) {
  const threads = SAMPLE_THREADS.map((t, i) => (i === 0 && SAMPLE_BOTS[1] ? { ...t, botId: SAMPLE_BOTS[1].id } : t));
  const mock = createMockBridge({ threads, messages: { [SAMPLE_THREADS[0]?.id ?? '']: [{ role: 'user', text: 'How did we do this autumn?' }, { role: 'assistant', text: VISUALS }] } });
  const calls: { channel: BridgeChannel; payload: unknown }[] = [];
  await page.exposeFunction('sampleInvoke', (channel: BridgeChannel, payload: never) => {
    calls.push({ channel, payload });
    return mock.invoke(channel, payload);
  });
  await page.exposeFunction('sampleCopy', (text: string) => mock.copyText?.(text) ?? false);
  const push = (channel: 'board' | 'run', payload: unknown) => page.evaluate(([to, what]) => (window as unknown as { samplePush: (to: unknown, what: unknown) => void }).samplePush(to, what), [channel, payload] as const);
  mock.onBoardChanged?.((payload) => void push('board', payload));
  await page.addInitScript((channels) => {
    const { sampleInvoke, sampleCopy } = window as unknown as Record<'sampleInvoke' | 'sampleCopy', (...args: unknown[]) => Promise<unknown>>;
    const listeners = { board: new Set<(payload: unknown) => void>(), run: new Set<(payload: unknown) => void>() };
    const on = (to: keyof typeof listeners) => (listener: (payload: unknown) => void) => {
      listeners[to].add(listener);
      return () => listeners[to].delete(listener);
    };
    Object.assign(window, {
      samplePush: (to: keyof typeof listeners, payload: unknown) => listeners[to].forEach((l) => l(payload)),
      majarra: { channels, invoke: sampleInvoke, copyText: sampleCopy, onRunEvent: on('run'), onBoardChanged: on('board') },
    });
  }, [...mock.channels]);
  return { mock, push, sent: (channel: BridgeChannel) => calls.filter((c) => c.channel === channel).map((c) => c.payload as Record<string, unknown>) };
}
