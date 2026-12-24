/**
 * UX-4 run panel / Activity view (docs/UX.md §2). The panel reads the chat's own run state
 * (published by ChatView, no second run.event subscription), so these tests drive the real
 * ChatView through the mock bridge and read the panel the way a screen reader would.
 */
import { Profiler } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { App } from '../src/App';
import type { MajarraBridge, ThreadSummary } from '../src/bridge';
import { ChatView } from '../src/chat/ChatView';
import { chatReducer, initialChat, type ChatState, type RunEvent } from '../src/chat/chatState';
import { activityView } from '../src/chat/activity';
import { createRunPanelStore, RunPanel } from '../src/runpanel/RunPanel';
import { createMockBridge, SAMPLE_THREADS, type MockBridge } from '../src/mockBridge';
import en from '../src/i18n/en.json';

const THREAD = SAMPLE_THREADS[0] as ThreadSummary;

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
  await user.click(await screen.findByRole('button', { name: new RegExp(THREAD.title) }));
  await screen.findByRole('heading', { name: THREAD.title });
  return user;
}

async function send(user: ReturnType<typeof userEvent.setup>, label = 'Your message') {
  await user.click(screen.getByRole('textbox', { name: label }));
  await user.keyboard('go{Enter}');
}

const panel = () => screen.getByRole('complementary', { name: 'Run activity' });
const steps = () => within(within(panel()).getByRole('list', { name: 'Steps of this run' })).getAllByRole('listitem');
const stepTexts = () => steps().map((li) => li.textContent?.replace(/\s+/g, ' ').trim());

describe('UX-4 run panel: timeline from the run events', () => {
  it('builds thinking → tool → approval → result from the FakeEngine approval script', async () => {
    const { bridge } = spied();
    const user = await renderApp(bridge);
    // No run yet: the strip, folded.
    expect(panel()).toHaveAttribute('data-mode', 'collapsible');

    await send(user);
    await waitFor(() => expect(bridge.sent).toHaveLength(1));
    expect(stepTexts()).toEqual([expect.stringMatching(/^Thinking.*In progress/)]);

    emit(bridge, { seq: 0, type: 'text_delta', text: 'I need to run a command.' });
    emit(bridge, { seq: 1, type: 'tool_call', toolCallId: 'tc-shell', name: 'shell', input: { command: 'dir' } });
    emit(bridge, { seq: 2, type: 'approval_request', approvalId: 'ap-shell', toolCallId: 'tc-shell', tool: 'shell', summary: 'dir', risk: 'high' });
    await nextFrame();

    const live = steps();
    expect(live).toHaveLength(4);
    expect(live[0]).toHaveTextContent(/Thinking.*Done/);
    expect(live[1]).toHaveTextContent(/Writing the reply.*Done/);
    expect(live[2]).toHaveTextContent(/Running a command.*dir.*Needs you/);
    expect(live[3]).toHaveTextContent(/Your approval.*dir.*Needs you/);
    // Suhail stands on the active step: the gate.
    expect(live[3]).toHaveAttribute('aria-current', 'step');

    await user.click(screen.getByRole('button', { name: 'Allow' }));
    emit(bridge, { seq: 3, type: 'text_delta', text: 'Done.' });
    emit(bridge, { seq: 4, type: 'usage', inputTokens: 1840, outputTokens: 412, cacheReadTokens: 1200, costUsd: 0.0186 });
    emit(bridge, { seq: 5, type: 'result', status: 'completed' });

    const done = steps();
    expect(done[2]).toHaveTextContent(/Ran a command.*Done/);
    expect(done[3]).toHaveTextContent(/Your approval.*Allowed/);
    expect(done.at(-1)).toHaveTextContent('Finished');
    expect(done.some((li) => li.hasAttribute('aria-current'))).toBe(false);

    const usage = within(panel()).getByRole('group', { name: 'Usage of this run' });
    expect(usage).toHaveTextContent('2,252');
    expect(usage).toHaveTextContent(/In.*1,840/);
    expect(usage).toHaveTextContent(/Out.*412/);
    expect(usage).toHaveTextContent(/Cache.*1,200/);
    // A plain chat runs on the plan: no dollars, whatever the tool reported.
    expect(usage).not.toHaveTextContent('$');
  });

  it('announces step changes politely, not each delta', async () => {
    const { bridge } = spied();
    const user = await renderApp(bridge);
    await send(user);
    await waitFor(() => expect(bridge.sent).toHaveLength(1));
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
    expect(within(panel()).queryByRole('button', { name: 'Stop this run' })).not.toBeInTheDocument();
    await send(user);
    await waitFor(() => expect(bridge.sent).toHaveLength(1));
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
          <RunPanel store={store} layout="wide" onStop={() => undefined} />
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
  return chatReducer(s, { type: 'events', at: 2500, events: [ev(2, { type: 'result', status: 'completed' })] });
}

function renderSnapshot(state: ChatState) {
  const store = createRunPanelStore();
  store.set({ threadId: 't', view: activityView(state), hasHistory: true });
  render(
    <RunPanel store={store} layout="wide" onStop={() => undefined} />,
  );
}

describe('UX-4 run panel: status in words', () => {
  it.each([
    [null, ['Thinking', 'Done', 'Needs you'], 'Running'],
    ['approved', ['Allowed', 'Finished'], 'Finished'],
    ['denied', ['Denied'], 'Finished'],
  ] as const)('decision %s', (decision, words, state) => {
    renderSnapshot(scripted(decision));
    const label = 'Run activity';
    const aside = screen.getByRole('complementary', { name: label });
    for (const word of words) expect(aside).toHaveTextContent(word);
    expect(within(aside).getByTestId('run-state')).toHaveTextContent(state);
  });

  it('shows step times and the run time once it ends', () => {
    renderSnapshot(scripted('approved'));
    const aside = screen.getByRole('complementary', { name: 'Run activity' });
    expect(aside).toHaveTextContent('0.5 s');
    expect(within(aside).getByTestId('run-elapsed')).toHaveTextContent('0:02');
  });

  it('reads from how the run stands, to its steps, to what it used', () => {
    renderSnapshot(scripted('approved'));
    const aside = screen.getByRole('complementary', { name: en.runPanelLabel });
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
    render(<RunPanel store={store} layout="wide" onStop={() => undefined} />);
    const group = screen.getByRole('group', { name: en.runPanelUsage });
    expect(within(group).queryByText(en.runPanelCost) !== null).toBe(shown);
    expect((group.textContent ?? '').includes('$')).toBe(shown && costUsd !== null);
    expect(group).toHaveTextContent(en.runPanelPlanUse);
  });

  it("a tool's step is said in plain words; its own name and the whole of its target are one press away", async () => {
    renderSnapshot(scripted('approved'));
    const aside = screen.getByRole('complementary', { name: en.runPanelLabel });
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

  it('speaks in Suhail’s voice when the thread has no run yet', () => {
    const store = createRunPanelStore();
    render(
      <RunPanel store={store} layout="wide" onStop={() => undefined} />,
    );
    const aside = screen.getByRole('complementary', { name: 'Run activity' });
    // No run yet: folded to the strip even on a roomy window; opening it shows Suhail's line.
    fireEvent.click(within(aside).getByRole('button', { expanded: false }));
    expect(aside).toHaveTextContent(en.runPanelEmpty);
  });
});

describe('UX-4 run panel: responsive', () => {
  const original = window.matchMedia;
  afterEach(() => {
    window.matchMedia = original;
  });

  function windowWidth(width: number) {
    window.matchMedia = ((query: string) => {
      const min = /min-width:\s*(\d+)px/.exec(query);
      const max = /max-width:\s*(\d+(?:\.\d+)?)px/.exec(query);
      const matches = (!min || width >= Number(min[1])) && (!max || width <= Number(max[1]));
      return { matches, media: query, addEventListener: () => undefined, removeEventListener: () => undefined };
    }) as unknown as typeof window.matchMedia;
  }

  it('is a side panel at 1280 with no toggle once a run starts, and a strip before', async () => {
    windowWidth(1280);
    const { bridge } = spied();
    const user = await renderApp(bridge);
    // An empty thread leaves the width to the chat: the panel is the folded strip.
    expect(panel()).toHaveAttribute('data-mode', 'collapsible');
    expect(within(panel()).getByRole('button', { name: 'Run steps' })).toHaveAttribute('aria-expanded', 'false');
    await send(user);
    await waitFor(() => expect(bridge.sent).toHaveLength(1));
    await waitFor(() => expect(panel()).toHaveAttribute('data-mode', 'side'));
    expect(panel()).toBeVisible();
    expect(screen.queryByRole('button', { name: /run steps/i })).not.toBeInTheDocument();
  });

  it('collapses between 1024 and 1279 behind a disclosure button', async () => {
    windowWidth(1100);
    const { bridge } = spied();
    const user = await renderApp(bridge);
    // A disclosure keeps one name; aria-expanded says whether the steps are shown.
    const toggle = within(panel()).getByRole('button', { name: 'Run steps' });
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    expect(within(panel()).queryByRole('list')).not.toBeInTheDocument();
    await send(user);
    await waitFor(() => expect(bridge.sent).toHaveLength(1));
    await user.click(toggle);
    expect(toggle).toHaveAttribute('aria-expanded', 'true');
    expect(within(panel()).getByRole('list', { name: 'Steps of this run' })).toBeInTheDocument();
    expect(toggle).toHaveFocus();
  });

  it('opens as a drawer below 1024: focus moves in, stays in, and goes back on Esc', async () => {
    windowWidth(800);
    const { bridge, calls } = spied();
    const user = await renderApp(bridge);
    // No run yet: nothing to open.
    expect(screen.queryByRole('button', { name: 'Show run steps' })).not.toBeInTheDocument();
    await send(user);
    await waitFor(() => expect(bridge.sent).toHaveLength(1));
    const open = screen.getByRole('button', { name: 'Show run steps' });
    expect(open).toHaveAttribute('aria-haspopup', 'dialog');
    expect(screen.queryByRole('complementary', { name: 'Run activity' })).not.toBeInTheDocument();

    await user.click(open);
    const dialog = screen.getByRole('dialog', { name: 'Run activity' });
    expect(dialog).toHaveAttribute('aria-modal', 'true');
    const close = within(dialog).getByRole('button', { name: 'Close' });
    expect(close).toHaveFocus();
    expect(within(dialog).getByRole('complementary', { name: 'Run activity' })).toBeInTheDocument();

    // Something under the drawer that takes the focus (an approval that just arrived) does not keep it.
    act(() => document.querySelector<HTMLElement>('textarea')?.focus());
    expect(close).toHaveFocus();

    // Tab cycles inside the drawer: close → stop → the logbook link (P4-F1) → close.
    await user.tab();
    expect(within(dialog).getByRole('button', { name: 'Stop this run' })).toHaveFocus();
    await user.tab();
    expect(within(dialog).getByRole('button', { name: 'Every past step is in the logbook' })).toHaveFocus();
    await user.tab();
    expect(close).toHaveFocus();
    await user.tab({ shift: true });
    expect(within(dialog).getByRole('button', { name: 'Every past step is in the logbook' })).toHaveFocus();

    fireEvent.keyDown(document.activeElement as Element, { key: 'Escape', code: 'Escape' });
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(open).toHaveFocus();
    // Esc closed the drawer only; the run keeps going.
    expect(calls('run.cancel')).toEqual([]);
  });
});
