import type { Page } from '@playwright/test';
import type { BridgeChannel } from '../src/bridge';
import { createMockBridge, SAMPLE_BOTS, SAMPLE_ROOM_MESSAGES, SAMPLE_ROOM_THREAD, SAMPLE_ROUTINES, SAMPLE_THREADS, type MockBridgeOptions } from '../src/mockBridge';

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

/** The whole app with sample data in it: the dev page's bridge, run here in the test and called from the page. */
export async function sampleApp(page: Page, options: MockBridgeOptions = {}): Promise<void> {
  const mock = createMockBridge({
    threads: [...SAMPLE_THREADS.map((t, i) => (i === 0 && SAMPLE_BOTS[1] ? { ...t, botId: SAMPLE_BOTS[1].id } : t)), SAMPLE_ROOM_THREAD],
    messages: { [SAMPLE_ROOM_THREAD.id]: SAMPLE_ROOM_MESSAGES },
    routines: SAMPLE_ROUTINES,
    documents: [
      {
        document: { id: id(1), name: 'Q3 report.docx', format: 'docx', title: 'Q3 report', at: '2026-12-23T09:00:00.000Z', kept: false },
        words: { title: 'Q3 report', blocks: [{ kind: 'paragraph', text: 'Revenue grew on the quarter before.' }] },
      },
    ],
    meetings: [{ id: id(2), series: 'Weekly marketing', title: 'Weekly sync', heldOn: '2026-12-08', summary: 'Planned the launch.', decisions: [], actions: [] }],
    ...options,
  });
  await page.exposeFunction('sampleInvoke', (channel: BridgeChannel, payload: never) => mock.invoke(channel, payload));
  await page.addInitScript((channels) => {
    const invoke = (window as unknown as { sampleInvoke: (channel: string, payload: unknown) => Promise<unknown> }).sampleInvoke;
    Object.defineProperty(window, 'majarra', { value: { channels, invoke, onRunEvent: () => () => undefined } });
  }, [...mock.channels]);
}
