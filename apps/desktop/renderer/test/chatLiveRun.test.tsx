import { describe, expect, it, vi } from 'vitest';
import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ThreadSummary } from '../src/bridge';
import { ChatView } from '../src/chat/ChatView';
import en from '../src/i18n/en.json';
import { createMockBridge, SAMPLE_THREADS, type MockBridge } from '../src/mockBridge';
import { appCommands } from '../src/palette/appCommands';
import type { RunPanelSnapshot } from '../src/runpanel/RunPanel';
import type { LiveRun } from '../src/shell/liveRuns';

// A run that works in the chat on screen: started here, or before the chat was opened. Either way
// the chat says what it does and has a button that stops this run and no other.

const THREAD = SAMPLE_THREADS[0] as ThreadSummary;
const RUN: LiveRun = {
  runId: 'run-9',
  threadId: THREAD.id,
  botId: null,
  doing: 'tool',
  act: 'running',
  line: 'pnpm build',
  tool: { toolCallId: 'c7', name: 'Bash', input: { command: 'pnpm build' } },
  since: Date.now() - 65_000,
};
const emit = (bridge: MockBridge, runId: string, event: Record<string, unknown>) => act(() => bridge.emit({ threadId: THREAD.id, event: { runId, ...event } }));
const frame = () => act(() => new Promise<void>((resolve) => requestAnimationFrame(() => resolve())));
const stop = () => screen.queryByRole('button', { name: en.runPanelStop });

async function open(liveRun: LiveRun | null) {
  const mock = createMockBridge({ threads: SAMPLE_THREADS, reply: 'manual', messages: { [THREAD.id]: [{ role: 'user', text: 'Build it' }] } });
  const bridge: MockBridge = Object.create(mock, { invoke: { value: vi.fn(mock.invoke) } }) as MockBridge;
  const onStop = vi.fn();
  const snaps: RunPanelSnapshot[] = [];
  const view = (run: LiveRun | null) => (
    <ChatView bridge={bridge} threadId={THREAD.id} liveRun={run} onStop={onStop} onRunSnapshot={(s) => void snaps.push(s)} />
  );
  const { rerender } = render(view(liveRun));
  const box = await screen.findByRole<HTMLTextAreaElement>('textbox', { name: en.chatPromptLabel });
  await waitFor(() => expect(screen.getByText('Build it')).toBeInTheDocument());
  return { bridge, onStop, box, snaps, user: userEvent.setup(), now: (run: LiveRun | null) => rerender(view(run)) };
}

describe('a chat opened while its bot works', () => {
  it('shows the step it is on, lets a message wait and gives the panel a run to show, before anything new is said', async () => {
    const { box, user, snaps } = await open(RUN);
    expect(within(await screen.findByRole('list', { name: en.toolsLabel })).getByRole('button')).toHaveTextContent('Running a command pnpm build');
    expect(screen.getByRole('status')).toHaveTextContent('Running a command');
    await user.type(box, 'and then test it');
    expect(screen.getByRole('button', { name: en.chatQueue })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: en.chatSteer })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: en.chatSend })).toBeNull();
    expect(snaps.at(-1)?.view).toMatchObject({ live: true, steps: [{ kind: 'tool', status: 'running' }] });
    // Its clock counts from when it began, not from now.
    expect(performance.now() - (snaps.at(-1)?.view?.startedAt ?? 0)).toBeGreaterThan(60_000);
  });

  it('goes on with its next event, and has the whole reply from main when it ends', async () => {
    const { bridge, now } = await open(RUN);
    await screen.findByRole('list', { name: en.toolsLabel });
    emit(bridge, 'run-9', { type: 'text_delta', seq: 41, text: 'Built.' });
    await frame();
    expect(screen.getAllByRole('article').at(-1)).toHaveTextContent('Built.');
    const read = vi.mocked(bridge.invoke);
    read.mockClear();
    emit(bridge, 'run-9', { type: 'result', seq: 42, status: 'completed' });
    now(null);
    await waitFor(() => expect(read).toHaveBeenCalledWith('thread.get', expect.objectContaining({ threadId: THREAD.id })));
    await waitFor(() => expect(screen.getByRole('button', { name: en.chatSend })).toBeInTheDocument());
    expect(stop()).toBeNull();
  });

  it('is not left waiting when the run ended unheard', async () => {
    const { now } = await open(RUN);
    await screen.findByRole('list', { name: en.toolsLabel });
    now(null);
    await waitFor(() => expect(screen.getByRole('button', { name: en.chatSend })).toBeInTheDocument());
  });

  it('leaves a run of another chat alone', async () => {
    await open({ ...RUN, threadId: 'elsewhere' });
    expect(screen.queryByRole('list', { name: en.toolsLabel })).toBeNull();
    expect(stop()).toBeNull();
  });
});

describe('stopping this run', () => {
  it('has a button at the message box, once, for as long as the run is on', async () => {
    const { bridge, box, user, onStop } = await open(null);
    expect(stop()).toBeNull();
    await user.type(box, 'go{Enter}');
    await waitFor(() => expect(bridge.sent).toHaveLength(1));
    const button = stop() as HTMLElement;
    expect(button.closest('.chat-composer')).not.toBeNull();
    await user.click(button);
    await user.click(screen.getByRole('button', { name: en.runPanelStopping }));
    expect(onStop.mock.calls).toEqual([[THREAD.id]]);
    // The cursor goes back to the words, since the button leaves with the run.
    expect(box).toHaveFocus();
    emit(bridge, 'run-1', { type: 'result', seq: 0, status: 'cancelled' });
    expect(screen.queryByRole('button', { name: en.runPanelStopping })).toBeNull();
    // The next run has a fresh one.
    await user.type(box, 'again{Enter}');
    await waitFor(() => expect(stop()).toBeInTheDocument());
  });

  it('is there while a question waits too', async () => {
    const { bridge, box, user } = await open(null);
    await user.type(box, 'go{Enter}');
    await waitFor(() => expect(bridge.sent).toHaveLength(1));
    emit(bridge, 'run-1', { type: 'approval_request', seq: 0, approvalId: 'a', toolCallId: 'c', tool: 'shell', summary: 'dir', risk: 'high' });
    expect(stop()).toBeInTheDocument();
  });

  it('is in the palette while this chat has a run, beside Stop all', () => {
    const base = { threads: [], canChat: true, newChat: vi.fn(), focusComposer: vi.fn(), openThread: vi.fn(), stopAll: vi.fn() };
    expect(appCommands(base).some((c) => c.id === 'stop-run')).toBe(false);
    const stopRun = vi.fn();
    const commands = appCommands({ ...base, stopRun });
    const at = commands.findIndex((c) => c.id === 'stop-run');
    expect(commands[at]?.label).toBe(en.runPanelStop);
    expect(commands[at + 1]?.id).toBe('stop-all');
    commands[at]?.run();
    expect(stopRun).toHaveBeenCalledOnce();
  });
});
