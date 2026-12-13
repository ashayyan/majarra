/**
 * P1-B7: the kill switch and Esc reach main. The header button, Ctrl+Shift+. and the palette
 * command call run.stopAll; Esc in an open thread calls run.cancel for that thread.
 */
import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { App } from '../src/App';
import type { MajarraBridge } from '../src/bridge';
import { I18nProvider } from '../src/i18n';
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
    <I18nProvider locale="ar" onLocaleChange={() => undefined}>
      <App bridge={bridge} />
    </I18nProvider>,
  );
  await screen.findByRole('button', { name: new RegExp(NEWEST.title) });
  return user;
}

const stopChord = () => fireEvent.keyDown(document.body, { key: '>', code: 'Period', ctrlKey: true, shiftKey: true });

describe('Stop all (P1-B7)', () => {
  it('the header button calls run.stopAll with no arguments', async () => {
    const { bridge, calls } = spied();
    const user = await renderApp(bridge);
    await user.click(screen.getByRole('button', { name: 'أوقف كل البوتات' }));
    expect(calls('run.stopAll')).toEqual([{}]);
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
    await user.keyboard('أوقف');
    await user.keyboard('{Enter}');
    expect(calls('run.stopAll')).toEqual([{}]);
  });

  it('ends a streaming reply as stopped in the thread', async () => {
    const { bridge } = spied({ stepMs: 300, reply: ['أ', 'ب', 'ت', 'ث', 'ج', 'ح'] });
    const user = await renderApp(bridge);
    await user.click(screen.getByRole('button', { name: new RegExp(NEWEST.title) }));
    await user.click(screen.getByRole('textbox', { name: 'رسالتك' }));
    await user.keyboard('سؤال{Enter}');
    await waitFor(() => expect(bridge.sent).toHaveLength(1));
    await user.click(screen.getByRole('button', { name: 'أوقف كل البوتات' }));
    expect(await screen.findByText('توقّف الرد.')).toBeInTheDocument();
  });

  it('a failed stop never throws into the app', async () => {
    const { bridge } = spied({ fail: { 'run.stopAll': 'INTERNAL' } });
    const user = await renderApp(bridge);
    await user.click(screen.getByRole('button', { name: 'أوقف كل البوتات' }));
    stopChord();
    expect(screen.getByRole('button', { name: 'أوقف كل البوتات' })).toBeInTheDocument();
  });
});

describe('Esc cancels the open thread (P1-B7)', () => {
  it('calls run.cancel with the open thread id', async () => {
    const { bridge, calls } = spied();
    const user = await renderApp(bridge);
    await user.click(screen.getByRole('button', { name: new RegExp(NEWEST.title) }));
    const box = await screen.findByRole('textbox', { name: 'رسالتك' });
    box.focus();
    await user.keyboard('{Escape}');
    expect(calls('run.cancel')).toEqual([{ threadId: NEWEST.id }]);
  });

  it('sends nothing for a new chat that has no thread yet', async () => {
    const { bridge, calls } = spied();
    const user = await renderApp(bridge);
    screen.getByRole('textbox', { name: 'رسالتك' }).focus();
    await user.keyboard('{Escape}');
    expect(calls('run.cancel')).toEqual([]);
  });
});
