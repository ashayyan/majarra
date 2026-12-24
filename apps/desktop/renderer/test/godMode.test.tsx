/**
 * God mode (2026-12-17): the full-screen warning cannot turn it on without the typed phrase, says
 * what the bot may do, the risks and what stays; the red bar counts down with
 * Stop, and goes away by itself at the end of the window and after the kill switch.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createMockBridge, type MockBridgeOptions } from '../src/mockBridge';
import type { BridgeChannel, GodModeSession, MajarraBridge } from '../src/bridge';
import { GodModeScreen } from '../src/godmode/GodModeScreen';
import { GOD_BAR_POLL_MS, GodModeBar } from '../src/godmode/GodModeBar';
import { clock, godPhraseMatches, readGodView } from '../src/godmode/api';
import { clockTime } from '../src/i18n/clock';
import en from '../src/i18n/en.json';

const T = '11111111-1111-4111-8111-111111111111';
const BOT = '33333333-3333-4333-8333-333333333333';

function bridgeWith(opts: MockBridgeOptions = {}) {
  const mock = createMockBridge(opts);
  const invoke = vi.fn((channel: BridgeChannel, payload: unknown) => mock.invoke(channel, payload as never));
  const bridge: MajarraBridge = { ...mock, channels: mock.channels, invoke: invoke as MajarraBridge['invoke'] };
  return { bridge, invoke };
}

afterEach(() => vi.useRealTimers());

describe('the phrase', () => {
  it('matches the phrase in shared/god-mode.ts', () => {
    const shared = readFileSync(join(process.cwd(), '../../../packages/shared/src/god-mode.ts'), 'utf8');
    expect(shared).toContain(`GOD_MODE_PHRASE = '${en.godPhrase}'`);
    expect(godPhraseMatches('  i TAKE the risk. ')).toBe(true);
    expect(godPhraseMatches('')).toBe(false);
    expect(godPhraseMatches('I take')).toBe(false);
  });

  it('reads only a well-formed view', () => {
    expect(readGodView({ sessions: [], paymentReady: false })).toEqual({ sessions: [], paymentReady: false });
    expect(readGodView({ sessions: [{ id: 'x' }], paymentReady: false })).toBeNull();
    expect(clock(3599)).toBe('59:59');
    expect(clock(3661)).toBe('1:01:01');
  });
});

describe('GodModeScreen', () => {
  const renderScreen = (botId: string | null = BOT, opts: MockBridgeOptions = {}) => {
    const b = bridgeWith(opts);
    const onClose = vi.fn();
    render(
      <GodModeScreen bridge={b.bridge} threadId={T} botId={botId} onClose={onClose} />,
    );
    return { ...b, onClose, user: userEvent.setup() };
  };

  it('shows exactly what the bot may do, the risks and what stays, as a full-screen dialog', () => {
    renderScreen();
    // Straight under the page: inside the chat it would open behind the sidebar.
    expect(screen.getByRole('dialog', { name: en.godTitle }).parentElement).toBe(document.body);
    for (const key of ['godMay1', 'godMay2', 'godMay3', 'godMay4', 'godMay5', 'godMay6', 'godRisk1', 'godRisk2', 'godRisk3', 'godFloor1', 'godFloor4', 'godFloor5', 'godFloor6', 'godFloor7'] as const) {
      expect(screen.getByText(en[key])).toBeInTheDocument();
    }
    expect(screen.getByRole('radio', { name: en.godWindow60 })).toBeChecked();
    expect(screen.getByRole('checkbox', { name: en.godUntilJob })).toBeChecked();
  });

  it('says in one sentence exactly what the choices turn on, and keeps it true as they change', async () => {
    const at = new Date(2026, 11, 24, 15, 20).getTime();
    vi.useFakeTimers({ now: at, shouldAdvanceTime: true });
    const { user } = renderScreen(BOT, { godPaymentReady: true });
    const on = screen.getByRole('button', { name: en.godOn });
    const says = () => (document.getElementById(on.getAttribute('aria-describedby') ?? '')?.textContent ?? '').replace(clockTime(at + 60 * 60_000), '{time}');
    expect(says()).toBe(`${en.godSumChatJob} ${en.godSumNoMoney}`);
    await user.click(screen.getByRole('radio', { name: en.godScopeBot }));
    await user.click(screen.getByRole('checkbox', { name: en.godUntilJob }));
    const cap = screen.getByRole('spinbutton', { name: en.godCap });
    await user.clear(cap);
    await user.type(cap, '250');
    expect(says()).toBe(`${en.godSumBot} ${en.godSumMoney.replace('{amount}', '$250')}`);
    // The page also says these still ask, so the sentence may not promise more.
    for (const key of ['godSumChat', 'godSumChatJob', 'godSumBot', 'godSumBotJob'] as const) expect(en[key]).toContain('except before a permanent delete or a system change');
  });

  it('promises no spending while no payment method is connected, whatever the cap', async () => {
    const { user } = renderScreen(BOT, { godPaymentReady: false });
    await screen.findByText(en.godNoPayment);
    const sum = () => document.getElementById(screen.getByRole('button', { name: en.godOn }).getAttribute('aria-describedby') ?? '')?.textContent ?? '';
    expect(sum()).toContain(en.godSumNoMoney);
    const cap = screen.getByRole('spinbutton', { name: en.godCap });
    await user.clear(cap);
    await user.type(cap, '250');
    expect(sum()).toContain(en.godSumNoPayment);
    expect(sum()).not.toContain('$250');
  });

  it('a cap it cannot keep is refused beside the field, and the button stays off', async () => {
    const { user } = renderScreen();
    const cap = screen.getByRole('spinbutton', { name: en.godCap });
    await user.clear(cap);
    await user.type(screen.getByRole('textbox'), en.godPhrase);
    expect(cap).toBeInvalid();
    expect(cap).toHaveAccessibleDescription(new RegExp(en.godCapBad.split('{max}')[0] ?? ''));
    expect(screen.getByRole('button', { name: en.godOn })).toBeDisabled();
  });

  it('covers the window from the document itself, and Tab stays inside', async () => {
    const { user } = renderScreen();
    const dialog = screen.getByRole('dialog', { name: en.godTitle });
    expect(dialog.parentElement).toBe(document.body);
    expect(screen.getByRole('heading', { level: 1 })).toHaveFocus();
    await user.tab({ shift: true });
    expect(screen.getByRole('button', { name: en.godKeepOff })).toHaveFocus();
    await user.tab();
    expect(dialog.contains(document.activeElement)).toBe(true);
    expect(screen.getByRole('radio', { name: en.godScopeChat })).toHaveFocus();
  });

  it('says so when it did not turn on, and stays open', async () => {
    const { user, onClose } = renderScreen(BOT, { fail: { 'godMode.enable': 'INTERNAL' } });
    await user.type(screen.getByRole('textbox'), `${en.godPhrase}{Enter}`);
    expect(await screen.findByRole('alert')).toHaveTextContent(en.godFailed);
    expect(onClose).not.toHaveBeenCalled();
  });

  it('cannot be turned on without the phrase', async () => {
    const { user, invoke } = renderScreen();
    const on = screen.getByRole('button', { name: en.godOn });
    expect(on).toBeDisabled();
    await user.type(screen.getByRole('textbox'), 'I take');
    expect(on).toBeDisabled();
    await user.click(on);
    expect(invoke).not.toHaveBeenCalledWith('godMode.enable', expect.anything());
  });

  it('turns on with the phrase, the window, the cap and the scope picked', async () => {
    const { user, invoke, onClose } = renderScreen();
    await user.click(screen.getByRole('radio', { name: en.godScopeBot }));
    await user.click(screen.getByRole('radio', { name: en.godWindow15 }));
    await user.click(screen.getByRole('checkbox', { name: en.godUntilJob }));
    const cap = screen.getByRole('spinbutton', { name: en.godCap });
    await user.clear(cap);
    await user.type(cap, '250');
    await user.type(screen.getByRole('textbox'), en.godPhrase);
    await user.click(screen.getByRole('button', { name: en.godOn }));
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(invoke).toHaveBeenCalledWith('godMode.enable', {
      scope: { kind: 'bot', botId: BOT },
      minutes: 15,
      untilJobEnd: false,
      cap: 250,
      currency: 'USD',
      phrase: en.godPhrase,
    });
  });

  it('starts in dollars with no cap; a plain chat has no bot choice', async () => {
    const { user, invoke } = renderScreen(null);
    expect(screen.queryByRole('radio', { name: en.godScopeBot })).toBeNull();
    // Beside what the bot may do, not alone above the choices.
    expect(screen.getByText(en.godPcNote).previousElementSibling).toHaveTextContent(en.godLead);
    expect(screen.getByRole('form', { name: en.godTitle })).not.toHaveTextContent(en.godPcNote);
    await user.type(screen.getByRole('textbox'), en.godPhrase);
    await user.click(screen.getByRole('button', { name: en.godOn }));
    await waitFor(() => expect(invoke).toHaveBeenCalledWith('godMode.enable', expect.objectContaining({ scope: { kind: 'chat', threadId: T }, currency: 'USD', cap: 0 })));
  });

  it('Esc and Keep it off leave with nothing turned on', async () => {
    const { user, onClose, invoke } = renderScreen();
    await user.keyboard('{Escape}');
    await user.click(screen.getByRole('button', { name: en.godKeepOff }));
    expect(onClose).toHaveBeenCalledTimes(2);
    expect(invoke).not.toHaveBeenCalledWith('godMode.enable', expect.anything());
  });

  it('says when no payment method is connected', async () => {
    renderScreen(BOT, { godPaymentReady: false });
    expect(await screen.findByText(en.godNoPayment)).toBeInTheDocument();
  });
});

describe('GodModeBar', () => {
  const session = (minutes: number): GodModeSession => ({
    id: 'g1',
    scope: { kind: 'chat', threadId: T },
    startedAt: new Date(Date.now()).toISOString(),
    endsAt: new Date(Date.now() + minutes * 60_000).toISOString(),
    untilJobEnd: true,
    cap: 100,
    currency: 'SAR',
    spent: 25,
  });
  const renderBar = (opts: MockBridgeOptions = {}) => {
    const b = bridgeWith(opts);
    render(
      <GodModeBar bridge={b.bridge} />,
    );
    return b;
  };

  it('draws nothing while God mode is off', async () => {
    const { invoke } = renderBar();
    await waitFor(() => expect(invoke).toHaveBeenCalledWith('godMode.get', {}));
    expect(screen.queryByRole('status')).toBeNull();
  });

  it('shows the time left, what was spent, and Stop turns it off', async () => {
    const { invoke } = renderBar({ godSessions: [session(60)] });
    const bar = await screen.findByRole('status');
    expect(bar).toHaveTextContent(en.godBarOn);
    expect(bar).toHaveTextContent(/(1:00:00|59:5\d) left/);
    expect(bar).toHaveTextContent('25 of 100 SAR spent');
    await userEvent.setup().click(screen.getByRole('button', { name: en.godBarStop }));
    expect(invoke).toHaveBeenCalledWith('godMode.stop', {});
    await waitFor(() => expect(screen.queryByRole('status')).toBeNull());
  });

  it('goes away by itself at the end of the window', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    renderBar({ godSessions: [session(0.05)] });
    expect(await screen.findByRole('status')).toBeInTheDocument();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(4_000);
    });
    await waitFor(() => expect(screen.queryByRole('status')).toBeNull());
  });

  it('goes away after the kill switch', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const { bridge } = renderBar({ godSessions: [session(60)] });
    expect(await screen.findByRole('status')).toBeInTheDocument();
    await bridge.invoke('run.stopAll', {});
    await act(async () => {
      await vi.advanceTimersByTimeAsync(GOD_BAR_POLL_MS);
    });
    await waitFor(() => expect(screen.queryByRole('status')).toBeNull());
  });
});
