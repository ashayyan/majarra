import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { App } from '../src/App';
import { createMockBridge, SAMPLE_BOTS, SAMPLE_THREADS } from '../src/mockBridge';
import type { JobView } from '../src/bridge';
import { KEY_GUARD_MS } from '../src/approval/ApprovalCard';
import { askOf, fakeWindow } from './helpers';
import en from '../src/i18n/en.json';

// The whole shell with a real chat in it: what opens the work panel, and what it must not lose.
let win: ReturnType<typeof fakeWindow> | null = null;
afterEach(() => {
  win?.restore();
  win = null;
});

const thread = SAMPLE_THREADS[1] as (typeof SAMPLE_THREADS)[number];
/** The sample chat with a plan that waits and a board. */
const planned = SAMPLE_THREADS[0] as (typeof SAMPLE_THREADS)[number];
const job = (over: Partial<JobView> = {}): JobView => ({
  id: 'job-1',
  threadId: thread.id,
  goal: 'Put the studio site online',
  status: 'running',
  budgetUsd: null,
  block: null,
  items: [
    { position: 0, title: 'Design the pages', evidence: { kind: 'file', path: 'a.html' }, status: 'done', attempts: 1, lastFailure: null, proof: 'a.html', needs: [], pays: false },
    { position: 1, title: 'Build the site', evidence: { kind: 'file', path: 'b.html' }, status: 'open', attempts: 0, lastFailure: null, proof: null, needs: [], pays: false },
  ],
  spentUsd: 0,
  spentEstimated: false,
  usage: { inputTokens: 0, outputTokens: 0, workMs: 0, runs: 0 },
  helpers: [],
  createdAt: '2026-12-24T09:00:00.000Z',
  updatedAt: '2026-12-24T09:00:00.000Z',
  ...over,
});

async function openChat(opts: Parameters<typeof createMockBridge>[0] = {}, chat = thread) {
  const mock = createMockBridge({ threads: SAMPLE_THREADS, reply: 'manual', ...opts });
  const invoke = vi.fn(mock.invoke);
  const bridge = { ...mock, invoke };
  const user = userEvent.setup();
  render(<App bridge={bridge} />);
  const list = await screen.findByRole('list', { name: en.threadsNav });
  await user.click(within(list).getByRole('button', { name: new RegExp(`^${chat.title}`) }));
  await screen.findByRole('heading', { level: 2, name: chat.title });
  return { bridge, user, invoke };
}
const panel = () => screen.getByRole('complementary', { name: en.workPanel, hidden: true });
const isOpen = () => panel().getAttribute('data-open') === 'true';

describe('work panel in a chat', () => {
  it('opens by itself for a plan that waits, with the board the chat filled beside it', async () => {
    await openChat({}, planned);
    await waitFor(() => expect(isOpen()).toBe(true));
    expect(within(panel()).getByRole('heading', { name: en.chatPlanTitle })).toBeInTheDocument();
    await waitFor(() => expect(within(panel()).getAllByRole('tab').map((tab) => tab.textContent)).toEqual([en.workTabPlan, en.boardTab]));
  });

  it('stays on what the person looks at when a plan comes', async () => {
    const { bridge, user } = await openChat({}, planned);
    await user.click(await within(panel()).findByRole('tab', { name: new RegExp(en.boardTab) }));
    await act(async () => void (await bridge.invoke('thread.send', { threadId: planned.id, text: 'Plan it again.' })));
    await waitFor(() => expect(within(panel()).getByText('Do the work in small steps')).toBeInTheDocument());
    expect(within(panel()).getByRole('tab', { name: new RegExp(en.boardTab) })).toHaveAttribute('aria-selected', 'true');
  });

  it('has no switch at Home; a saved chat has one, closed, with its plan and the way to the logbook', async () => {
    const { user } = await openChat();
    expect(isOpen()).toBe(false);
    await user.click(screen.getByRole('button', { name: en.workPanel }));
    expect(isOpen()).toBe(true);
    expect(within(panel()).getAllByRole('tab').map((tab) => tab.textContent)).toEqual([en.workTabPlan]);
    expect(within(panel()).getByRole('button', { name: en.runPanelLogbook })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: new RegExp(`^${en.chatNew}(?! with| in)`) }));
    expect(screen.queryByRole('button', { name: en.workPanel })).toBeNull();
    expect(isOpen()).toBe(false);
  });

  it('a plan opens it by itself, once: closed, it stays closed while the plan goes on', async () => {
    const { bridge, user } = await openChat();
    act(() => bridge.emitJobUpdated(job()));
    await waitFor(() => expect(isOpen()).toBe(true));
    expect(within(panel()).getByRole('tab', { name: en.workTabPlan })).toHaveAttribute('aria-selected', 'true');
    expect(within(panel()).getByText('Build the site')).toBeInTheDocument();
    await user.click(within(panel()).getByRole('button', { name: en.workPanelClose }));
    act(() => bridge.emitJobUpdated(job({ updatedAt: '2026-12-24T09:05:00.000Z' })));
    expect(isOpen()).toBe(false);
    // Its switch in the title bar still brings it back.
    const toggle = screen.getByRole('button', { name: en.workPanel });
    expect(toggle).toHaveAttribute('aria-pressed', 'false');
    await user.click(toggle);
    expect(isOpen()).toBe(true);
    expect(toggle).toHaveAttribute('aria-pressed', 'true');
  });

  it('a question of the plan brings it back, since the work waits for you', async () => {
    const { bridge, user } = await openChat();
    act(() => bridge.emitJobUpdated(job()));
    await waitFor(() => expect(isOpen()).toBe(true));
    await user.click(within(panel()).getByRole('button', { name: en.workPanelClose }));
    const asks = job({ status: 'blocked', block: { kind: 'decision', question: 'Which domain?' }, updatedAt: '2026-12-24T09:06:00.000Z' });
    act(() => bridge.emitJobUpdated(asks));
    await waitFor(() => expect(isOpen()).toBe(true));
  });

  it('under 760 px it never covers the chat by itself; its switch says there is something', async () => {
    win = fakeWindow(390);
    const bridge = createMockBridge({ threads: SAMPLE_THREADS, reply: 'manual' });
    const user = userEvent.setup();
    render(<App bridge={bridge} />);
    await user.click(screen.getByRole('button', { name: en.railMenu }));
    const list = await screen.findByRole('list', { name: en.threadsNav });
    await user.click(within(list).getByRole('button', { name: new RegExp(`^${thread.title}`) }));
    act(() => bridge.emitJobUpdated(job()));
    const toggle = await screen.findByRole('button', { name: en.workPanel });
    expect(isOpen()).toBe(false);
    await user.click(toggle);
    expect(isOpen()).toBe(true);
  });

  it('goes under Settings with the chat and comes back with it', async () => {
    const { bridge, user } = await openChat();
    act(() => bridge.emitJobUpdated(job()));
    await waitFor(() => expect(isOpen()).toBe(true));
    await user.click(screen.getByRole('button', { name: en.settingsTitle }));
    expect(isOpen()).toBe(false);
    await user.keyboard('{Escape}');
    await waitFor(() => expect(isOpen()).toBe(true));
  });
});

describe('the title bar', () => {
  it('says whose chat it is and how it goes, inside the main surface', async () => {
    const { bridge } = await openChat();
    const main = screen.getByRole('main');
    const bar = main.querySelector<HTMLElement>('.title-bar');
    expect(bar).not.toBeNull();
    expect(within(bar as HTMLElement).getByRole('heading', { level: 2, name: thread.title })).toBeInTheDocument();
    expect(within(bar as HTMLElement).getByText(en.botStateIdle)).toBeInTheDocument();
    expect(bridge).toBeDefined();
  });

  it('puts Stop all before the chat\'s own buttons and the panel switch, so none of them moves', async () => {
    const { bridge } = await openChat();
    const bar = screen.getByRole('main').querySelector<HTMLElement>('.title-bar') as HTMLElement;
    act(() => bridge.emit({ threadId: 'elsewhere', event: { runId: 'r', seq: 1, ts: '2026-12-24T10:00:00.000Z', type: 'text_delta', text: 'Hi' } }));
    const names = within(bar).getAllByRole('button').map((b) => b.getAttribute('aria-label') ?? b.textContent);
    expect(names.slice(0, 1)).toEqual([en.stopAll]);
    expect(names.slice(-2)).toEqual([en.chatMore, en.workPanel]);
  });

  it('gives the whole title as a tooltip where it is cut', async () => {
    await openChat();
    expect(screen.getByRole('heading', { level: 2, name: thread.title })).toHaveAttribute('title', thread.title);
  });

  it('says a limit as its own state, with a planet that stands still', async () => {
    const { bridge } = await openChat({ threads: [{ ...thread, botId: SAMPLE_BOTS[0]?.id }] as never, bots: SAMPLE_BOTS });
    const bar = screen.getByRole('main').querySelector<HTMLElement>('.title-bar') as HTMLElement;
    const say = (event: object) => act(() => bridge.emit({ threadId: thread.id, event: { runId: 'r', ts: '2026-12-24T10:00:00.000Z', ...event } }));
    // Nobody here started it: a routine, or the phone.
    say({ type: 'text_delta', text: 'Hi', seq: 0 });
    expect(await within(bar).findByText(en.botStateThinking)).toBeInTheDocument();
    say({ type: 'error', code: 'RATE_LIMITED', message: 'x', retryable: true, seq: 1 });
    expect(within(bar).getByText(en.botStateLimit)).toBeInTheDocument();
    expect(bar.querySelector('.planet')).toHaveAttribute('data-state', 'error');
  });

  it('says a bot is at work in a chat opened in the middle of its run', async () => {
    const bridge = createMockBridge({ threads: SAMPLE_THREADS, reply: 'manual' });
    render(<App bridge={bridge} />);
    const list = await screen.findByRole('list', { name: en.threadsNav });
    const say = (event: object) => act(() => bridge.emit({ threadId: thread.id, event: { runId: 'r', ts: '2026-12-24T10:00:00.000Z', ...event } }));
    say({ type: 'text_delta', text: 'Hi', seq: 4 });
    await userEvent.setup().click(within(list).getByRole('button', { name: new RegExp(`^${thread.title}`) }));
    const bar = screen.getByRole('main').querySelector<HTMLElement>('.title-bar') as HTMLElement;
    expect(await within(bar).findByText(en.botStateThinking)).toBeInTheDocument();
    say({ type: 'result', seq: 5, status: 'completed' });
    expect(await within(bar).findByText(en.botStateIdle)).toBeInTheDocument();
  });

  it('has the page\'s first heading while the sidebar is a shut drawer', async () => {
    win = fakeWindow(390);
    render(<App bridge={createMockBridge({ threads: SAMPLE_THREADS, reply: 'manual' })} />);
    const heads = () => screen.getAllByRole('heading', { level: 1 }).filter((h) => !h.closest('[inert]'));
    expect(heads()).toHaveLength(1);
    win.resize(1440);
    expect(heads()).toHaveLength(1);
  });

  it('has one menu at home, with a new bot, God mode and the rooms, and no chat to name', async () => {
    const user = userEvent.setup();
    render(<App bridge={createMockBridge({ threads: SAMPLE_THREADS, reply: 'manual' })} />);
    const bar = screen.getByRole('main').querySelector<HTMLElement>('.title-bar') as HTMLElement;
    await screen.findByRole('button', { name: /^Fix CI on Windows runner/ });
    expect(within(bar).queryByRole('heading')).toBeNull();
    // An empty head would take the word off Stop all (shell.css).
    expect(bar.querySelector('.chat-head')).toBeNull();
    const buttons = within(bar).getAllByRole('button');
    expect(buttons.map((b) => b.getAttribute('aria-label'))).toEqual([en.galaxyMore]);
    await user.click(buttons[0] as HTMLElement);
    expect(screen.getAllByRole('menuitem').map((el) => el.textContent)).toEqual(expect.arrayContaining([en.botNew, en.godOpen]));
  });
});

describe('Esc and what it reaches', () => {
  const live = (event: object) => ({ threadId: thread.id, event: { runId: 'r', ts: '2026-12-24T10:00:00.000Z', ...event } });
  const sent = (invoke: { mock: { calls: readonly (readonly unknown[])[] } }, channel: string) => invoke.mock.calls.filter(([c]) => c === channel).map(([, p]) => p);
  async function running() {
    const { bridge, user, invoke } = await openChat();
    act(() => bridge.emit(live({ type: 'tool_call', toolCallId: 'c', name: 'Bash', input: { command: 'pnpm build' }, seq: 0 })));
    return { bridge, user, invoke };
  }

  it('on the panel\'s switch it puts the panel away, and the run goes on', async () => {
    const { user, invoke } = await running();
    await user.click(screen.getByRole('button', { name: en.workPanel }));
    expect(isOpen()).toBe(true);
    await user.keyboard('{Escape}');
    expect(isOpen()).toBe(false);
    expect(screen.getByRole('button', { name: en.workPanel })).toHaveFocus();
    // Shut: nothing left to put away, and still nothing stops.
    await user.keyboard('{Escape}');
    act(() => screen.getByRole('button', { name: en.chatMore }).focus());
    await user.keyboard('{Escape}');
    expect(sent(invoke, 'run.cancel')).toEqual([]);
  });

  it('in the chat itself it still stops the run', async () => {
    const { user, invoke } = await running();
    await user.click(screen.getByRole('textbox', { name: en.chatPromptLabel }));
    await user.keyboard('{Escape}');
    expect(sent(invoke, 'run.cancel')).toEqual([{ threadId: thread.id }]);
  });

  it.each([en.chatMore, en.workPanel])('while a question waits it denies it from the title bar too (%s), and stops nothing', async (name) => {
    const { bridge, user, invoke } = await running();
    act(() => bridge.emit(live({ type: 'approval_request', approvalId: 'a1', toolCallId: 'c', tool: 'Bash', summary: 'pnpm build', risk: 'high', seq: 1 })));
    await screen.findByRole('region', { name: askOf('Bash') });
    await new Promise((done) => setTimeout(done, KEY_GUARD_MS + 50));
    // The panel is open beside the question: Esc answers the question first.
    if (name === en.workPanel) await user.click(screen.getByRole('button', { name }));
    act(() => screen.getByRole('button', { name }).focus());
    await user.keyboard('{Escape}');
    await waitFor(() => expect(sent(invoke, 'approval.decide')).toEqual([{ approvalId: 'a1', decision: 'deny' }]));
    expect(sent(invoke, 'run.cancel')).toEqual([]);
    expect(isOpen()).toBe(name === en.workPanel);
  });
});

describe('the bars for the PC, God mode and recording, and Stop all', () => {
  it('stand in one quiet strip over the whole window, empty most of the time', () => {
    const { container } = render(<App bridge={createMockBridge({ reply: 'manual' })} />);
    const strip = container.querySelector('.status-strip');
    expect(strip?.parentElement).toBe(container.querySelector('.shell'));
    expect(strip).toBeEmptyDOMElement();
  });

  it('stay in reach while the panel or the menu covers a narrow window', async () => {
    win = fakeWindow(700);
    const bridge = createMockBridge({ threads: SAMPLE_THREADS, reply: 'manual' });
    const user = userEvent.setup();
    const stops = vi.fn();
    const { container } = render(<App bridge={bridge} onStopAll={stops} />);
    const menu = () => user.click(screen.getByRole('button', { name: en.railMenu }));
    const reach = () => screen.getAllByRole('button', { name: en.stopAll }).filter((b) => !b.closest('[inert]'));
    await menu();
    await user.click(within(await screen.findByRole('list', { name: en.threadsNav })).getByRole('button', { name: new RegExp(`^${thread.title}`) }));
    act(() => bridge.emit({ threadId: thread.id, event: { runId: 'r', seq: 0, ts: '2026-12-24T10:00:00.000Z', type: 'text_delta', text: 'Hi' } }));
    const strip = container.querySelector('.status-strip');

    await user.click(await screen.findByRole('button', { name: en.workPanel }));
    expect(screen.getByRole('main', { hidden: true })).toHaveAttribute('inert');
    expect(strip?.closest('[inert]')).toBeNull();
    expect(reach()).toHaveLength(1);
    expect(panel()).toContainElement(reach()[0] as HTMLElement);
    await user.click(reach()[0] as HTMLElement);
    expect(isOpen()).toBe(true);
    await user.click(within(panel()).getByRole('button', { name: en.workPanelClose }));

    await menu();
    expect(strip?.closest('[inert]')).toBeNull();
    expect(reach()).toHaveLength(1);
    // It never takes the drawer's first focus, and using it leaves the drawer open.
    expect(reach()[0]).not.toHaveFocus();
    await user.click(reach()[0] as HTMLElement);
    expect(screen.getByRole('dialog', { name: en.railMenu })).toBeInTheDocument();
    expect(stops).toHaveBeenCalledTimes(2);
  });
});
