/**
 * UX-4 run panel / Activity view (docs/UX.md §2). The panel reads the chat's own run state
 * (published by ChatView, no second run.event subscription), so these tests drive the real
 * ChatView through the mock bridge and read the panel the way a screen reader would.
 */
import { Profiler } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { App } from '../src/App';
import type { MajarraBridge, ThreadSummary } from '../src/bridge';
import { ChatView } from '../src/chat/ChatView';
import { chatReducer, initialChat, type ChatState, type RunEvent } from '../src/chat/chatState';
import { activityView } from '../src/chat/activity';
import { stepsShown } from '../src/chat/stepsShown';
import { createRunPanelStore, RunPanel } from '../src/runpanel/RunPanel';
import { createMockBridge, SAMPLE_THREADS, type MockBridge } from '../src/mockBridge';
import { fakeWindow, yesTo } from './helpers';
import en from '../src/i18n/en.json';

const THREAD = SAMPLE_THREADS[1] as ThreadSummary;

function spied() {
  const mock = createMockBridge({ threads: SAMPLE_THREADS, reply: 'manual' });
  const invoke = vi.fn(mock.invoke);
  const bridge = { ...mock, invoke: invoke as MajarraBridge['invoke'] } as MockBridge;
  const calls = (channel: string) => invoke.mock.calls.filter(([c]) => c === channel).map(([, p]) => p);
  return { bridge, calls };
}

const emit = (bridge: MockBridge, event: Record<string, unknown>) =>
  act(() => bridge.emit({ threadId: THREAD.id, event: { runId: 'run-1', ...event } }));

const nextFrame = () => act(() => new Promise<void>((resolve) => requestAnimationFrame(() => resolve())));

async function renderApp(bridge: MajarraBridge) {
  const user = userEvent.setup();
  render(
    <App bridge={bridge} />,
  );
  await user.click(await screen.findByRole('button', { name: new RegExp(`^${THREAD.title}`) }));
  await screen.findByRole('heading', { name: THREAD.title });
  return user;
}

async function send(user: ReturnType<typeof userEvent.setup>, label = 'Your message') {
  await user.click(screen.getByRole('textbox', { name: label }));
  await user.keyboard('go{Enter}');
}

const panel = () => screen.getByRole('region', { name: en.runPanelLabel, hidden: true });
/** Opens the work panel from its switch in the title bar. */
const openPanel = async (user: ReturnType<typeof userEvent.setup>) => user.click(await screen.findByRole('button', { name: en.workPanel }));
const steps = () => within(within(panel()).getByRole('list', { name: 'Steps of this run' })).getAllByRole('listitem');
const stepTexts = () => steps().map((li) => li.textContent?.replace(/\s+/g, ' ').trim());

describe('UX-4 run panel: timeline from the run events', () => {
  it('builds thinking → tool → approval → result from the FakeEngine approval script', async () => {
    stepsShown.set('full');
    const { bridge } = spied();
    const user = await renderApp(bridge);
    // No run yet: no steps, and the panel stays closed.
    expect(within(panel()).queryByRole('list', { name: 'Steps of this run' })).toBeNull();
    expect(screen.getByRole('button', { name: en.workPanel })).toHaveAttribute('aria-pressed', 'false');

    await send(user);
    await waitFor(() => expect(bridge.sent).toHaveLength(1));
    await openPanel(user);
    expect(stepTexts()).toEqual([expect.stringMatching(/^Thinking.*In progress/)]);

    emit(bridge, { seq: 0, type: 'text_delta', text: 'I need to run a command.' });
    emit(bridge, { seq: 1, type: 'tool_call', toolCallId: 'tc-shell', name: 'shell', input: { command: 'dir' } });
    emit(bridge, { seq: 2, type: 'approval_request', approvalId: 'ap-shell', toolCallId: 'tc-shell', tool: 'shell', summary: 'dir', risk: 'high' });
    await nextFrame();

    const live = steps();
    expect(live).toHaveLength(4);
    expect(live[0]).toHaveTextContent(/Thinking.*Done/);
    expect(live[1]).toHaveTextContent(/Writing the reply.*Done/);
    expect(live[2]).toHaveTextContent(/Wants to run this command.*dir.*Needs you/);
    expect(live[3]).toHaveTextContent(/Your approval.*dir.*Needs you/);
    // Suhail stands on the active step: the gate.
    expect(live[3]).toHaveAttribute('aria-current', 'step');

    await user.click(screen.getByRole('button', { name: yesTo('shell') }));
    emit(bridge, { seq: 3, type: 'text_delta', text: 'Done.' });
    emit(bridge, { seq: 4, type: 'usage', inputTokens: 1840, outputTokens: 412, cacheReadTokens: 1200, costUsd: 0.0186 });
    emit(bridge, { seq: 5, type: 'result', status: 'completed' });

    const done = steps();
    expect(done[2]).toHaveTextContent(/Ran a command.*Done/);
    expect(done[3]).toHaveTextContent(/Your approval.*Allowed/);
    expect(done.at(-1)).toHaveTextContent('Finished');
    expect(done.some((li) => li.hasAttribute('aria-current'))).toBe(false);

    const usage = within(panel()).getByRole('group', { name: en.runPanelUsage });
    expect(usage).toHaveTextContent('2,252');
    expect(usage).toHaveTextContent(/In.*1,840/);
    expect(usage).toHaveTextContent(/Out.*412/);
    expect(usage).toHaveTextContent(/Cache.*1,200/);
    // This chat runs on a plan, so there is no price (planPays.test.tsx has a bot on a key).
    expect(usage).not.toHaveTextContent('$');
  });

  it('announces step changes politely, not each delta', async () => {
    const { bridge } = spied();
    const user = await renderApp(bridge);
    await send(user);
    await waitFor(() => expect(bridge.sent).toHaveLength(1));
    await openPanel(user);
    const status = within(panel()).getByRole('status');
    expect(status).toHaveAttribute('aria-live', 'polite');

    emit(bridge, { seq: 0, type: 'tool_call', toolCallId: 'tc-1', name: 'Read', input: { file_path: 'a.md' } });
    expect(status).toHaveTextContent('Reading a file: Running');
    emit(bridge, { seq: 1, type: 'text_delta', text: 'a' });
    await nextFrame();
    expect(status).toHaveTextContent('Writing the reply: In progress');
    const observer = vi.fn();
    const mo = new MutationObserver(observer);
    mo.observe(status, { childList: true, characterData: true, subtree: true });
    for (let seq = 2; seq < 40; seq++) {
      emit(bridge, { seq, type: 'text_delta', text: 'b' });
      if (seq % 5 === 0) await nextFrame();
    }
    await nextFrame();
    await Promise.resolve();
    mo.disconnect();
    expect(observer).not.toHaveBeenCalled();
  });
});

describe('UX-4 run panel: stop', () => {
  it('"Stop this run" calls run.cancel for the open thread, and is gone once the run ends', async () => {
    const { bridge, calls } = spied();
    const user = await renderApp(bridge);
    expect(screen.queryByRole('button', { name: 'Stop this run', hidden: true })).not.toBeInTheDocument();
    await send(user);
    await waitFor(() => expect(bridge.sent).toHaveLength(1));
    await openPanel(user);
    await user.click(within(panel()).getByRole('button', { name: 'Stop this run' }));
    expect(calls('run.cancel')).toEqual([{ threadId: THREAD.id }]);
    expect(within(panel()).getByRole('button', { name: 'Stopping…' })).toHaveAttribute('aria-disabled', 'true');
    emit(bridge, { seq: 0, type: 'result', status: 'cancelled' });
    expect(within(panel()).queryByRole('button', { name: /Stop/ })).not.toBeInTheDocument();
    expect(steps().at(-1)).toHaveTextContent('Stopped');
  });
});

describe('UX-4 run panel: render budget', () => {
  it('does not render for streamed text deltas', async () => {
    const { bridge } = spied();
    const store = createRunPanelStore();
    let commits = 0;
    const user = userEvent.setup();
    render(
      <>
        <ChatView bridge={bridge} threadId={THREAD.id} onRunSnapshot={store.set} />
        <Profiler id="panel" onRender={() => commits++}>
          <RunPanel store={store} onStop={() => undefined} />
        </Profiler>
      </>,
    );
    await screen.findByText('Nothing here yet. Write the first message below.');
    await send(user);
    await waitFor(() => expect(bridge.sent).toHaveLength(1));
    emit(bridge, { seq: 0, type: 'text_delta', text: 'first' });
    await nextFrame();
    const before = commits;
    for (let seq = 1; seq <= 120; seq++) {
      emit(bridge, { seq, type: 'text_delta', text: ' more' });
      if (seq % 10 === 0) await nextFrame();
    }
    await nextFrame();
    expect(commits).toBe(before);

    emit(bridge, { seq: 121, type: 'tool_call', toolCallId: 'tc-1', name: 'Bash', input: { command: 'ls' } });
    expect(commits).toBeGreaterThan(before);
  });
});

/** A state built from the FakeEngine approval script, for the panel alone. */
function scripted(decision: 'approved' | 'denied' | null): ChatState {
  const ev = (seq: number, body: Record<string, unknown>) => ({ runId: 'r', seq, ...body }) as RunEvent;
  let s = chatReducer(initialChat('t'), { type: 'loaded', messages: [] });
  s = chatReducer(s, { type: 'submit', localId: 'l', text: 'go', at: 0 });
  s = chatReducer(s, {
    type: 'events',
    at: 500,
    events: [
      ev(0, { type: 'tool_call', toolCallId: 'tc', name: 'shell', input: { command: 'dir' } }),
      ev(1, { type: 'approval_request', approvalId: 'ap', toolCallId: 'tc', tool: 'shell', summary: 'dir', risk: 'high' }),
    ],
  });
  if (!decision) return s;
  s = chatReducer(s, { type: 'decided', approvalId: 'ap', outcome: decision });
  return chatReducer(s, { type: 'events', at: 2500, events: [ev(2, { type: 'usage', inputTokens: 80, outputTokens: 40 }), ev(3, { type: 'result', status: 'completed' })] });
}

function renderSnapshot(state: ChatState) {
  const store = createRunPanelStore();
  store.set({ threadId: 't', view: activityView(state), hasHistory: true });
  render(
    <RunPanel store={store} onStop={() => undefined} />,
  );
}

describe('UX-4 run panel: status in words', () => {
  it.each([
    [null, ['Thinking', 'Done', 'Needs you'], 'Running'],
    ['approved', ['Allowed', 'Finished'], 'Finished'],
    ['denied', ['Denied'], 'Finished'],
  ] as const)('decision %s', (decision, words, state) => {
    renderSnapshot(scripted(decision));
    const aside = panel();
    for (const word of words) expect(aside).toHaveTextContent(word);
    expect(within(aside).getByTestId('run-state')).toHaveTextContent(state);
  });

  it('shows step times and the run time once it ends', () => {
    renderSnapshot(scripted('approved'));
    const aside = panel();
    expect(aside).toHaveTextContent('0.5 s');
    expect(within(aside).getByTestId('run-elapsed')).toHaveTextContent('0:02');
  });

  it('reads from how the run stands, to its steps, to what it used', () => {
    stepsShown.set('full');
    renderSnapshot(scripted('approved'));
    const aside = panel();
    const order = [within(aside).getByTestId('run-elapsed'), within(aside).getByRole('list', { name: en.runPanelSteps }), within(aside).getByRole('group', { name: en.runPanelUsage })];
    for (let i = 1; i < order.length; i += 1) {
      expect((order[i - 1] as HTMLElement).compareDocumentPosition(order[i] as HTMLElement) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    }
    // What a step was about can be read whole even where the row cuts it.
    expect(within(aside).getAllByText('dir')[0]).toHaveAttribute('title', 'dir');
  });

  it.each([
    [true, 0.4, false],
    [undefined, 0.4, false],
    [false, 0.4, true],
    [undefined, null, false],
    [false, null, true],
  ] as const)('plan %s, cost %s: money shown %s', (plan, costUsd, shown) => {
    const view = activityView(scripted('approved'));
    if (!view) throw new Error('no view');
    const usage = { inputTokens: 10, outputTokens: 5, cacheTokens: 0, costUsd, costEstimated: false, planUnits: [{ unit: 'premium_request' as const, amount: 2 }] };
    const store = createRunPanelStore();
    store.set({ threadId: 't', view: { ...view, usage }, hasHistory: true, ...(plan !== undefined && { plan }) });
    render(<RunPanel store={store} onStop={() => undefined} />);
    const group = screen.getByRole('group', { name: en.runPanelUsage });
    expect(within(group).queryByText(en.runPanelCost) !== null).toBe(shown);
    expect((group.textContent ?? '').includes('$')).toBe(shown && costUsd !== null);
    expect(group).toHaveTextContent(en.runPanelPlanUse);
  });

  it('says what a reply used only where there is something to say, and its tokens only with every step on show', () => {
    renderSnapshot(scripted('approved'));
    expect(screen.queryByRole('group', { name: en.runPanelUsage })).toBeNull();
    act(() => stepsShown.set('full'));
    expect(screen.getByRole('group', { name: en.runPanelUsage })).toHaveTextContent(en.runPanelTokens);
    // The goal over it has numbers of its own, so these say whose they are.
    expect(screen.getByText(en.runPanelUsage)).toBeVisible();
  });

  it('says nothing of numbers its run has not reported', () => {
    stepsShown.set('full');
    const view = activityView(scripted('approved'));
    if (!view) throw new Error('no view');
    const store = createRunPanelStore();
    store.set({ threadId: 't', view: { ...view, usage: null }, hasHistory: true, plan: false });
    render(<RunPanel store={store} onStop={() => undefined} />);
    expect(screen.queryByRole('group', { name: en.runPanelUsage })).toBeNull();
  });

  it("a tool's step is said in plain words; its own name and the whole of its target are one press away", async () => {
    renderSnapshot(scripted('approved'));
    const aside = panel();
    const user = userEvent.setup();
    const step = within(aside).getByRole('button', { name: /^Ran a command/ });
    expect(step).toHaveAttribute('aria-expanded', 'false');
    expect(aside).not.toHaveTextContent('shell');
    step.focus();
    await user.keyboard('{Enter}');
    expect(step).toHaveAttribute('aria-expanded', 'true');
    const detail = document.getElementById(step.getAttribute('aria-controls') ?? '');
    expect(detail).toHaveTextContent('shell');
    expect(detail).toHaveTextContent('dir');
    await user.keyboard('{Enter}');
    expect(aside).not.toHaveTextContent('shell');
  });

  it('says so in words when nothing has run in the chat', () => {
    render(<RunPanel store={createRunPanelStore()} onStop={() => undefined} />);
    expect(panel()).toHaveTextContent(en.runPanelEmpty);
    expect(within(panel()).queryByRole('button')).toBeNull();
  });
});

describe('run steps in the work panel', () => {
  let win: ReturnType<typeof fakeWindow> | null = null;
  afterEach(() => {
    win?.restore();
    win = null;
  });

  it('a run never opens the panel by itself: its switch appears, and the steps are in Plan', async () => {
    const { bridge } = spied();
    const user = await renderApp(bridge);
    await send(user);
    await waitFor(() => expect(bridge.sent).toHaveLength(1));
    const side = screen.getByRole('complementary', { name: en.workPanel, hidden: true });
    expect(side).toHaveAttribute('data-open', 'false');
    await openPanel(user);
    expect(side).toHaveAttribute('data-open', 'true');
    expect(within(side).getByRole('tabpanel', { name: en.workTabPlan })).toContainElement(panel());
    expect(within(panel()).getByRole('list', { name: 'Steps of this run' })).toBeInTheDocument();
  });

  it('under 760 px it covers the chat; closing it gives the focus back and lets the run go on', async () => {
    const { bridge, calls } = spied();
    const user = await renderApp(bridge);
    win = fakeWindow(390);
    win.resize(390);
    await send(user);
    await waitFor(() => expect(bridge.sent).toHaveLength(1));
    await openPanel(user);
    expect(screen.getByRole('main', { hidden: true })).toHaveAttribute('inert');
    await user.click(screen.getByRole('button', { name: en.workPanelClose }));
    expect(screen.getByRole('main')).not.toHaveAttribute('inert');
    await waitFor(() => expect(screen.getByRole('button', { name: en.workPanel })).toHaveFocus());
    expect(calls('run.cancel')).toEqual([]);
  });

  it('a question that came while the panel covered the chat has the focus once the panel is closed', async () => {
    const { bridge } = spied();
    const user = await renderApp(bridge);
    win = fakeWindow(390);
    win.resize(390);
    await send(user);
    await waitFor(() => expect(bridge.sent).toHaveLength(1));
    await openPanel(user);
    emit(bridge, { seq: 0, type: 'approval_request', approvalId: 'a1', toolCallId: 'c1', tool: 'Bash', summary: 'dir', risk: 'high' });
    await screen.findByRole('button', { name: en.approvalDeny, hidden: true });
    await user.click(screen.getByRole('button', { name: en.workPanelClose }));
    await waitFor(() => expect(screen.getByRole('button', { name: en.approvalDeny })).toHaveFocus());
  });
});
