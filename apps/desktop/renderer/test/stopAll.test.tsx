/**
 * P1-B7: the kill switch and Esc reach main. The title bar button, Ctrl+Shift+. and the palette
 * command call run.stopAll; Esc in an open thread calls run.cancel for that thread.
 */
import { describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { App } from '../src/App';
import type { MajarraBridge } from '../src/bridge';
import en from '../src/i18n/en.json';
import { createMockBridge, SAMPLE_THREADS, type MockBridge, type MockBridgeOptions } from '../src/mockBridge';

const NEWEST = SAMPLE_THREADS[2] as (typeof SAMPLE_THREADS)[number];

function spied(options: MockBridgeOptions = {}) {
  const mock = createMockBridge({ threads: SAMPLE_THREADS, ...options });
  const invoke = vi.fn(mock.invoke);
  const bridge = { ...mock, invoke: invoke as MajarraBridge['invoke'] } as MockBridge;
  const calls = (channel: string) => invoke.mock.calls.filter(([c]) => c === channel).map(([, p]) => p);
  return { bridge, invoke, calls };
}

async function renderApp(bridge: MajarraBridge) {
  const user = userEvent.setup();
  render(
    <App bridge={bridge} />,
  );
  await screen.findByRole('button', { name: new RegExp(`^${NEWEST.title}`) });
  return user;
}

/** The title bar's Stop all is there while something runs, in any chat. */
const startsRunning = (bridge: MockBridge) =>
  act(() => bridge.emit({ threadId: 'elsewhere', event: { runId: 'r', seq: 1, ts: '2026-12-24T10:00:00.000Z', type: 'text_delta', text: 'Hi' } }));

const stopChord = () => fireEvent.keyDown(document.body, { key: '>', code: 'Period', ctrlKey: true, shiftKey: true });

describe('Stop all (P1-B7)', () => {
  it('the title bar button calls run.stopAll with no arguments', async () => {
    const { bridge, calls } = spied();
    const user = await renderApp(bridge);
    startsRunning(bridge);
    await user.click(screen.getByRole('button', { name: en.stopAll }));
    expect(calls('run.stopAll')).toEqual([{}]);
  });

  it('is there from the start of a run, before its engine has said a word, until its end', async () => {
    const { bridge } = spied();
    await renderApp(bridge);
    act(() => bridge.emit({ threadId: NEWEST.id, event: { type: 'run_started', runId: 'r', seq: 0 } }));
    expect(screen.getByRole('button', { name: en.stopAll })).toBeInTheDocument();
    act(() => bridge.emit({ threadId: NEWEST.id, event: { type: 'result', runId: 'r', seq: 0, status: 'cancelled' } }));
    expect(screen.queryByRole('button', { name: en.stopAll })).toBeNull();
  });

  it('Ctrl+Shift+. calls run.stopAll', async () => {
    const { bridge, calls } = spied();
    await renderApp(bridge);
    stopChord();
    expect(calls('run.stopAll')).toEqual([{}]);
  });

  it('the palette command calls run.stopAll', async () => {
    const { bridge, calls } = spied();
    const user = await renderApp(bridge);
    fireEvent.keyDown(document.body, { key: 'k', code: 'KeyK', ctrlKey: true });
    await user.keyboard('stop all');
    await user.keyboard('{Enter}');
    expect(calls('run.stopAll')).toEqual([{}]);
  });

  it('ends a streaming reply as stopped in the thread', async () => {
    const { bridge } = spied({ stepMs: 300, reply: ['a', 'b', 'c', 'd', 'e', 'f'] });
    const user = await renderApp(bridge);
    await user.click(screen.getByRole('button', { name: new RegExp(`^${NEWEST.title}`) }));
    await user.click(screen.getByRole('textbox', { name: 'Your message' }));
    await user.keyboard('question{Enter}');
    await waitFor(() => expect(bridge.sent).toHaveLength(1));
    await user.click(await screen.findByRole('button', { name: en.stopAll }));
    expect(await screen.findByText('The reply stopped.')).toBeInTheDocument();
  });

  it('a failed stop never throws into the app', async () => {
    const { bridge } = spied({ fail: { 'run.stopAll': 'INTERNAL' } });
    const user = await renderApp(bridge);
    startsRunning(bridge);
    await user.click(screen.getByRole('button', { name: en.stopAll }));
    stopChord();
    expect(screen.getByRole('button', { name: en.stopAll })).toBeInTheDocument();
  });
});

describe('Esc cancels the open thread (P1-B7)', () => {
  it('calls run.cancel with the open thread id', async () => {
    const { bridge, calls } = spied();
    const user = await renderApp(bridge);
    await user.click(screen.getByRole('button', { name: new RegExp(`^${NEWEST.title}`) }));
    const box = await screen.findByRole('textbox', { name: 'Your message' });
    box.focus();
    await user.keyboard('{Escape}');
    expect(calls('run.cancel')).toEqual([{ threadId: NEWEST.id }]);
  });

  it('sends nothing for a new chat that has no thread yet', async () => {
    const { bridge, calls } = spied();
    const user = await renderApp(bridge);
    screen.getByRole('textbox', { name: 'Your message' }).focus();
    await user.keyboard('{Escape}');
    expect(calls('run.cancel')).toEqual([]);
  });
});
