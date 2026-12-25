/** God mode and control of the PC are one bar with one Stop, which ends all it says; the keyboard goes on from the report. */
import { describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { BridgeChannel, GodModeSession, MajarraBridge } from '../src/bridge';
import { GodModeBar } from '../src/godmode/GodModeBar';
import en from '../src/i18n/en.json';
import { createMockBridge, SAMPLE_BOTS, type MockBridgeOptions } from '../src/mockBridge';
import { PcBar } from '../src/pc/PcBar';

const BOT = SAMPLE_BOTS[0]?.id ?? '';
const session: GodModeSession = {
  id: 'g1',
  scope: { kind: 'bot', botId: BOT },
  startedAt: new Date().toISOString(),
  endsAt: new Date(Date.now() + 3_600_000).toISOString(),
  untilJobEnd: true,
  cap: 0,
  currency: 'USD',
  spent: 0,
};

function show(options: MockBridgeOptions = {}) {
  const mock = createMockBridge({ bots: SAMPLE_BOTS, godSessions: [session], pcActive: [BOT], ...options });
  const invoke = vi.fn((channel: BridgeChannel, payload: unknown) => mock.invoke(channel, payload as never));
  const bridge = { ...mock, invoke } as MajarraBridge;
  render(
    <>
      <GodModeBar bridge={bridge} />
      <PcBar bridge={bridge} />
      <form className="chat-composer">
        <textarea aria-label="message" />
      </form>
    </>,
  );
  return { invoke, user: userEvent.setup() };
}

describe('one bar', () => {
  it('says both in the God mode bar, and its Stop ends both', async () => {
    const { invoke, user } = show();
    const bar = await screen.findByText(en.godBarOn);
    await waitFor(() => expect(bar.closest('.god-bar')).toHaveTextContent(en.godBarControl));
    expect(screen.getAllByRole('status')).toHaveLength(1);
    expect(screen.queryByText(en.pcBarOne)).toBeNull();
    await user.click(screen.getByRole('button', { name: en.godBarStop }));
    await waitFor(() => expect(screen.queryByRole('status')).toBeNull());
    // God mode first: while it is on, main gives the bots it covers their control back.
    const stops = invoke.mock.calls.map(([channel]) => channel).filter((c) => c.endsWith('.stop'));
    expect(stops).toEqual(['godMode.stop', 'pc.stop']);
    expect(invoke).toHaveBeenCalledWith('pc.stop', {});
  });

  it('says nothing of control that no bot holds', async () => {
    show({ pcActive: [] });
    const bar = (await screen.findByText(en.godBarOn)).closest('.god-bar');
    expect(bar).toHaveTextContent(en.godPlaceOn.replace('{place}', en.godThisPc));
    expect(bar).not.toHaveTextContent(en.godBarControl);
  });

  it('paused, God mode controls nothing, so the bar of a bot at the controls is there', async () => {
    show({ godSessions: [{ ...session, target: { kind: 'pc' }, status: 'paused', waiting: 0 }] });
    expect(await screen.findByText(en.godPaused)).toBeInTheDocument();
    expect(await screen.findByText(en.pcBarOne)).toBeInTheDocument();
  });

  it('control that did not end keeps a bar of its own, which says when its Stop did not go through', async () => {
    const { user } = show({ fail: { 'pc.stop': 'INTERNAL' } });
    await user.click(await screen.findByRole('button', { name: en.godBarStop }));
    expect(await screen.findByText(en.pcBarOne)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: en.pcBarStop }));
    expect(await screen.findByRole('alert')).toHaveTextContent(en.godBarFailed);
  });
});

describe('the keyboard after a bar is gone', () => {
  it('goes to the message box', async () => {
    const { user } = show();
    await user.click(await screen.findByRole('button', { name: en.godBarStop }));
    await waitFor(() => expect(screen.getByRole('textbox', { name: 'message' })).toHaveFocus());
  });

  it('goes to the report where that is open', async () => {
    const { user } = show({ godSessions: [], pcActive: [BOT] });
    const report = document.createElement('div');
    report.className = 'god-report';
    report.innerHTML = '<h3 data-focus="title" tabindex="-1">Report</h3>';
    document.body.append(report);
    await user.click(await screen.findByRole('button', { name: en.pcBarStop }));
    await waitFor(() => expect(screen.getByRole('heading', { name: 'Report' })).toHaveFocus());
    report.remove();
  });
});
