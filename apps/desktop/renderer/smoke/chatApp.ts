import type { Page } from '@playwright/test';
import type { BridgeChannel } from '../src/bridge';
import { createMockBridge, SAMPLE_BOTS, SAMPLE_THREADS, type MockBridgeOptions } from '../src/mockBridge';
import { openSide, side } from './side';

export const PLANNED = SAMPLE_THREADS[0]?.id ?? '';
export const TALK = SAMPLE_THREADS[1]?.id ?? '';
const TITLES = new Map(SAMPLE_THREADS.map((t) => [t.id, t.title]));

const CODE = `const slots = new Map<string, number>();

/** One free slot for this name, or none. */
export function take(name: string): number | undefined {
  for (let i = 0; i < 4; i++) {
    if (!slots.has(name)) return i; // the first one wins
  }
  return undefined;
}`;
const FORMULA = String.raw`$$p = 1 - \frac{k!}{(k-n)!\,k^n}$$`;
const SPLIT = String.raw`$\prescript{14}{6}{C}$`;
const FENCE = '```';

const TALKED: NonNullable<MockBridgeOptions['messages']>[string] = [
  { role: 'user', text: 'Why does the Windows runner fail only now and then?' },
  {
    role: 'assistant',
    text: `Two tests take the same port. This is the part that hands out a port:\n\n${FENCE}ts\n${CODE}\n${FENCE}\n\nWith $n$ runs at once, the chance that two of them meet is\n\n${FORMULA}\n\nand the log names the build ${SPLIT}, which is the old one.`,
  },
  { role: 'user', text: 'Then give each test a port of its own.' },
  {
    role: 'assistant',
    text: 'Done. Each test asks for a free port when it starts, and gives it back when it ends.',
    tools: [
      { name: 'Read', input: { file_path: 'test/ports.ts' } },
      { name: 'Edit', input: { file_path: 'test/ports.ts', old_string: 'take(name)', new_string: 'free()' } },
      { name: 'Bash', input: { command: 'npm test' } },
    ],
    why: { code: 'backup', detail: 'claude RATE_LIMITED' },
  },
];

type Answer = (payload: Record<string, unknown>) => unknown;
/** What main pushes to a chat. */
const PUSHES = ['onRunEvent', 'onThreadUpdated', 'onThreadChanged', 'onSideEvent', 'onToolOutput'] as const;
type Push = (typeof PUSHES)[number];

/** The app with chats worth opening, main's pushes for them, and any channel answered another way. */
export async function chatApp(page: Page, options: MockBridgeOptions = {}, answers: Partial<Record<BridgeChannel, Answer>> = {}) {
  const threads = SAMPLE_THREADS.map((t, i) => (i < 2 && SAMPLE_BOTS[i] ? { ...t, botId: SAMPLE_BOTS[i].id } : t));
  const planned: typeof TALKED = [
    { role: 'user', text: 'Plan the new site.' },
    { role: 'assistant', text: 'I wrote a plan. Read it before I start.' },
  ];
  const mock = createMockBridge({ threads, messages: { [TALK]: TALKED, [PLANNED]: planned }, ...options });
  const calls: { channel: BridgeChannel; payload: Record<string, unknown> }[] = [];
  await page.exposeFunction('sampleInvoke', (channel: BridgeChannel, payload: never) => {
    calls.push({ channel, payload });
    return answers[channel]?.(payload) ?? mock.invoke(channel, payload);
  });
  await page.exposeFunction('sampleCopy', (text: string) => mock.copyText?.(text) ?? false);
  const push = async (to: Push, payload: unknown) => {
    if (page.isClosed()) return;
    // The page may go while a last push is under way.
    await page
      .evaluate(([name, what]) => (window as unknown as { samplePush?: (name: unknown, what: unknown) => void }).samplePush?.(name, what), [to, payload] as const)
      .catch(() => undefined);
  };
  for (const name of PUSHES) mock[name]((payload) => void push(name, payload));
  await page.addInitScript(
    ({ channels, pushes }) => {
      const { sampleInvoke, sampleCopy } = window as unknown as Record<'sampleInvoke' | 'sampleCopy', (...args: unknown[]) => Promise<unknown>>;
      const listeners: Record<string, Set<(payload: unknown) => void>> = {};
      const on: Record<string, unknown> = {};
      for (const name of pushes) {
        const mine = new Set<(payload: unknown) => void>();
        listeners[name] = mine;
        on[name] = (listener: (payload: unknown) => void) => {
          mine.add(listener);
          return () => mine.delete(listener);
        };
      }
      Object.assign(window, {
        samplePush: (to: string, payload: unknown) => listeners[to]?.forEach((l) => l(payload)),
        majarra: { channels, invoke: sampleInvoke, copyText: sampleCopy, ...on },
      });
    },
    { channels: [...mock.channels], pushes: [...PUSHES] },
  );
  return { mock, push, sent: (channel: BridgeChannel) => calls.filter((c) => c.channel === channel).map((c) => c.payload) };
}

export const chatName = (id: string) => TITLES.get(id) ?? '';

/** A chat's row in the sidebar. */
export const chatRow = (page: Page, id: string) => side(page).locator('.thread-pick', { hasText: chatName(id) });

export async function openChat(page: Page, id: string) {
  await page.goto('/');
  await openSide(page);
  await chatRow(page, id).click();
  // Home has the same message box: only the title says that the chat itself is there.
  await page.locator('.chat-title', { hasText: chatName(id) }).waitFor();
  await page.locator('.chat-box').waitFor();
}
