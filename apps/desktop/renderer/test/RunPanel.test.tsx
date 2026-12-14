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
import { I18nProvider, type Locale } from '../src/i18n';
import { createMockBridge, SAMPLE_THREADS, type MockBridge } from '../src/mockBridge';
import ar from '../src/i18n/ar.json';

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

async function renderApp(bridge: MajarraBridge, locale: Locale = 'en') {
  const user = userEvent.setup();
  render(
    <I18nProvider locale={locale} onLocaleChange={() => undefined}>
      <App bridge={bridge} />
    </I18nProvider>,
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
const runLine = () => screen.queryByRole('button', { name: 'Show run steps' });
/** UX-10: Activity is a closed drawer; the run line's button opens it. */
async function openSteps(user: ReturnType<typeof userEvent.setup>) {
  const open = runLine();
  expect(open).not.toBeNull();
  await user.click(open as HTMLElement);
  await screen.findByRole('dialog', { name: 'Run activity' });
}
const steps = () => within(within(panel()).getByRole('list', { name: 'Steps of this run' })).getAllByRole('listitem');
const stepTexts = () => steps().map((li) => li.textContent?.replace(/\s+/g, ' ').trim());

describe('UX-4 run panel: timeline from the run events', () => {
  it('builds thinking → tool → approval → result from the FakeEngine approval script', async () => {
    const { bridge } = spied();
    const user = await renderApp(bridge);
    // No run yet: no run line, nothing to open.
    expect(runLine()).toBeNull();

    await send(user);
    await waitFor(() => expect(bridge.sent).toHaveLength(1));
    await openSteps(user);
    expect(stepTexts()).toEqual([expect.stringMatching(/^Thinking.*In progress/)]);

    emit(bridge, { seq: 0, type: 'text_delta', text: 'I need to run a command.' });
    emit(bridge, { seq: 1, type: 'tool_call', toolCallId: 'tc-shell', name: 'shell', input: { command: 'dir' } });
    emit(bridge, { seq: 2, type: 'approval_request', approvalId: 'ap-shell', toolCallId: 'tc-shell', tool: 'shell', summary: 'dir', risk: 'high' });
    await nextFrame();
    // UX-10: a new approval closes the drawer, so its card in the thread is not covered; Deny keeps the focus.
    expect(screen.queryByRole('dialog', { name: 'Run activity' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Deny' })).toHaveFocus();
    await openSteps(user);

    const live = steps();
    expect(live).toHaveLength(4);
    expect(live[0]).toHaveTextContent(/Thinking.*Done/);
    expect(live[1]).toHaveTextContent(/Writing the reply.*Done/);
    expect(live[2]).toHaveTextContent(/shell.*dir.*Waiting for you/);
    expect(live[3]).toHaveTextContent(/Your approval.*dir.*Waiting for you/);
    // Suhail stands on the active step: the gate.
    expect(live[3]).toHaveAttribute('aria-current', 'step');

    await user.click(screen.getByRole('button', { name: 'Allow' }));
    emit(bridge, { seq: 3, type: 'text_delta', text: 'Done.' });
    emit(bridge, { seq: 4, type: 'usage', inputTokens: 1840, outputTokens: 412, cacheReadTokens: 1200, costUsd: 0.0186 });
    emit(bridge, { seq: 5, type: 'result', status: 'completed' });

    const done = steps();
    expect(done[2]).toHaveTextContent(/shell.*Done/);
    expect(done[3]).toHaveTextContent(/Your approval.*Allowed/);
    expect(done.at(-1)).toHaveTextContent('Finished');
    expect(done.some((li) => li.hasAttribute('aria-current'))).toBe(false);

    const usage = within(panel()).getByRole('group', { name: 'Usage of this run' });
    expect(usage).toHaveTextContent('2,252');
    expect(usage).toHaveTextContent(/In.*1,840/);
    expect(usage).toHaveTextContent(/Out.*412/);
    expect(usage).toHaveTextContent(/Cache.*1,200/);
    expect(usage).toHaveTextContent('$0.019');
  });

  it('announces step changes politely, not each delta', async () => {
    const { bridge } = spied();
    const user = await renderApp(bridge);
    await send(user);
    await waitFor(() => expect(bridge.sent).toHaveLength(1));
    await openSteps(user);
    const status = within(panel()).getByRole('status');
    expect(status).toHaveAttribute('aria-live', 'polite');

    emit(bridge, { seq: 0, type: 'tool_call', toolCallId: 'tc-1', name: 'Read', input: { file_path: 'a.md' } });
    expect(status).toHaveTextContent('Read: Running');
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
    expect(runLine()).toBeNull();
    await send(user);
    await waitFor(() => expect(bridge.sent).toHaveLength(1));
    await openSteps(user);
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
      <I18nProvider locale="en" onLocaleChange={() => undefined}>
        <ChatView bridge={bridge} threadId={THREAD.id} onRunSnapshot={store.set} />
        <Profiler id="panel" onRender={() => commits++}>
          <RunPanel store={store} onStop={() => undefined} />
        </Profiler>
      </I18nProvider>,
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

function renderSnapshot(state: ChatState, locale: Locale) {
  const store = createRunPanelStore();
  store.set({ threadId: 't', view: activityView(state), hasHistory: true });
  render(
    <I18nProvider locale={locale} onLocaleChange={() => undefined}>
      <RunPanel store={store} onStop={() => undefined} />
    </I18nProvider>,
  );
  fireEvent.click(screen.getByRole('button', { name: locale === 'en' ? 'Show run steps' : ar.runPanelShow }));
}

describe('UX-4 run panel: status in words, both languages', () => {
  it.each([
    ['en', null, ['Thinking', 'Done', 'Waiting for you'], 'Running'],
    ['ar', null, ['يفكّر', ar.toolDone, 'ينتظرك'], ar.runStateLive],
    ['en', 'approved', ['Allowed', 'Finished'], 'Finished'],
    ['ar', 'approved', ['سمحت به', ar.runFinished], ar.runFinished],
    ['en', 'denied', ['Denied'], 'Finished'],
    ['ar', 'denied', ['رفضته'], ar.runFinished],
  ] as const)('%s, decision %s', (locale, decision, words, state) => {
    renderSnapshot(scripted(decision), locale);
    const label = locale === 'en' ? 'Run activity' : 'نشاط التشغيل';
    const aside = screen.getByRole('complementary', { name: label });
    for (const word of words) expect(aside).toHaveTextContent(word);
    expect(within(aside).getByTestId('run-state')).toHaveTextContent(state);
  });

  it('shows step times as tabular numbers and the run time once it ends', () => {
    renderSnapshot(scripted('approved'), 'en');
    const aside = screen.getByRole('complementary', { name: 'Run activity' });
    expect(aside).toHaveTextContent('0.5 s');
    expect(within(aside).getByTestId('run-elapsed')).toHaveTextContent('0:02');
  });

  it('shows nothing until the thread has a run: no line, no drawer', () => {
    const store = createRunPanelStore();
    const { container } = render(
      <I18nProvider locale="ar" onLocaleChange={() => undefined}>
        <RunPanel store={store} onStop={() => undefined} />
      </I18nProvider>,
    );
    expect(container).toBeEmptyDOMElement();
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

  it.each([1280, 1100])('is a closed drawer at %i too, opened from the run line by keyboard (UX-10)', async (width) => {
    windowWidth(width);
    const { bridge } = spied();
    const user = await renderApp(bridge);
    expect(runLine()).toBeNull();
    await send(user);
    await waitFor(() => expect(bridge.sent).toHaveLength(1));
    // Closed by default: the thread keeps the width, the run line says where the run is.
    expect(screen.queryByRole('complementary', { name: 'Run activity' })).not.toBeInTheDocument();
    const open = runLine() as HTMLElement;
    expect(open).toHaveAttribute('aria-expanded', 'false');
    expect(open).toHaveAttribute('aria-keyshortcuts', 'Control+Shift+A');
    open.focus();
    await user.keyboard('{Enter}');
    const dialog = screen.getByRole('dialog', { name: 'Run activity' });
    expect(within(dialog).getByRole('button', { name: 'Close' })).toHaveFocus();
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(open).toHaveFocus();
  });

  it('Ctrl+Shift+A opens the drawer from anywhere in the window', async () => {
    const { bridge } = spied();
    const user = await renderApp(bridge);
    await send(user);
    await waitFor(() => expect(bridge.sent).toHaveLength(1));
    await user.keyboard('{Control>}{Shift>}A{/Shift}{/Control}');
    const dialog = screen.getByRole('dialog', { name: 'Run activity' });
    expect(within(dialog).getByRole('button', { name: 'Close' })).toHaveFocus();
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
