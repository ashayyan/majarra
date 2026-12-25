/**
 * God mode: the full-screen warning takes the goal and the place, cannot turn it on without the typed
 * phrase, and says what the bot may do, the risks and what stays; the red bar counts down with Stop,
 * goes away by itself at the end of the window and after the kill switch, and waits after a restart.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createMockBridge, type MockBridgeOptions } from '../src/mockBridge';
import type { BridgeChannel, GodModeSession, MajarraBridge } from '../src/bridge';
import { GodModeScreen } from '../src/godmode/GodModeScreen';
import { GodModeBar } from '../src/godmode/GodModeBar';
import { GOD_POLL_MS } from '../src/godmode/watch';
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

const PHRASE = en.godPhraseLabel.replace('{phrase}', en.godPhrase);
const SERVER = { draft: { name: 'Home server', kind: 'ssh', host: 'home.example.com', port: 22, user: 'deploy', keyFile: null, os: 'linux', workdir: '/srv/app' } };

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
  /** Main has said where the chat works, so the button may come on. */
  const placed = () => screen.findByRole('radio', { name: en.machineThisPc, checked: true });

  it('shows exactly what the bot may do, the risks and what stays, as a full-screen dialog', () => {
    renderScreen();
    // Straight under the page: inside the chat it would open behind the sidebar.
    expect(screen.getByRole('dialog', { name: en.godTitle }).parentElement).toBe(document.body);
    for (const key of ['godMay1', 'godMay2', 'godMay3', 'godMay4', 'godMay5', 'godMay6', 'godRisk1', 'godRisk2', 'godRisk3', 'godRisk4', 'godRisk5', 'godFloor1', 'godFloor2', 'godFloor4', 'godFloor5', 'godFloor6', 'godFloor7', 'godFloor8', 'godFloor9', 'godCovers'] as const) {
      expect(screen.getByText(en[key])).toBeInTheDocument();
    }
    expect(screen.getByRole('radio', { name: en.godWindow60 })).toBeChecked();
    expect(screen.getByRole('checkbox', { name: en.godUntilJob })).toBeChecked();
  });

  it('says in one sentence exactly what the choices turn on, and keeps it true as they change', async () => {
    const at = new Date(2026, 11, 24, 15, 20).getTime();
    vi.useFakeTimers({ now: at, shouldAdvanceTime: true });
    const { user } = renderScreen(BOT, { godPaymentReady: true });
    await placed();
    const said = (key: 'godSumChatJob' | 'godSumBot') => en[key].replace('{place}', en.godThisPc);
    const on = screen.getByRole('button', { name: en.godOn });
    const says = () => (document.getElementById(on.getAttribute('aria-describedby') ?? '')?.textContent ?? '').replace(clockTime(at + 60 * 60_000), '{time}');
    expect(says()).toBe(`${said('godSumChatJob')} ${en.godSumNoMoney} ${en.godSumWaits}`);
    await user.click(screen.getByRole('radio', { name: en.godScopeBot }));
    await user.click(screen.getByRole('checkbox', { name: en.godUntilJob }));
    const cap = screen.getByRole('spinbutton', { name: en.godCap });
    await user.clear(cap);
    await user.type(cap, '250');
    expect(says()).toBe(`${said('godSumBot')} ${en.godSumMoney.replace('{amount}', '$250')} ${en.godSumWaits}`);
  });

  it('promises no spending while no payment method is connected, whatever the cap', async () => {
    const { user } = renderScreen(BOT, { godPaymentReady: false });
    await screen.findByText(en.godNoPayment);
    await placed();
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
    await user.type(screen.getByRole('textbox', { name: PHRASE }), en.godPhrase);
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
    expect(screen.getByRole('textbox', { name: en.godGoal })).toHaveFocus();
  });

  it('says so when it did not turn on, and stays open', async () => {
    const { user, onClose } = renderScreen(BOT, { fail: { 'godMode.enable': 'INTERNAL' } });
    await placed();
    await user.type(screen.getByRole('textbox', { name: PHRASE }), `${en.godPhrase}{Enter}`);
    expect(await screen.findByRole('alert')).toHaveTextContent(en.godFailed);
    expect(onClose).not.toHaveBeenCalled();
  });

  it('the button needs the exact phrase', async () => {
    const { user, invoke } = renderScreen();
    await placed();
    const on = screen.getByRole('button', { name: en.godOn });
    expect(on).toBeDisabled();
    await user.type(screen.getByRole('textbox', { name: PHRASE }), 'I take');
    expect(on).toBeDisabled();
    await user.click(on);
    expect(invoke).not.toHaveBeenCalledWith('godMode.enable', expect.anything());
    await user.type(screen.getByRole('textbox', { name: PHRASE }), ' the risk');
    expect(on).toBeEnabled();
  });

  it('turns on with the phrase, the window, the cap and the scope picked', async () => {
    const { user, invoke, onClose } = renderScreen();
    await placed();
    await user.click(screen.getByRole('radio', { name: en.godScopeBot }));
    await user.click(screen.getByRole('radio', { name: en.godWindow15 }));
    await user.click(screen.getByRole('checkbox', { name: en.godUntilJob }));
    const cap = screen.getByRole('spinbutton', { name: en.godCap });
    await user.clear(cap);
    await user.type(cap, '250');
    await user.type(screen.getByRole('textbox', { name: PHRASE }), en.godPhrase);
    await user.click(screen.getByRole('button', { name: en.godOn }));
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(invoke).toHaveBeenCalledWith('godMode.enable', {
      scope: { kind: 'bot', botId: BOT },
      target: { kind: 'pc' },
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
    // Beside what it covers, not alone above the choices.
    expect(screen.getByText(en.godPcNote).previousElementSibling).toHaveTextContent(en.godCovers);
    await placed();
    await user.type(screen.getByRole('textbox', { name: PHRASE }), en.godPhrase);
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

  it('the place is sent, never guessed', async () => {
    const { bridge, invoke } = bridgeWith({ delayMs: { 'machine.ofThread': 60 } });
    const server = (await bridge.invoke('machine.add', SERVER as never)) as { data: { id: string } };
    const onClose = vi.fn();
    const user = userEvent.setup();
    render(<GodModeScreen bridge={bridge} threadId={T} botId={BOT} onClose={onClose} />);
    await user.type(screen.getByRole('textbox', { name: PHRASE }), en.godPhrase);
    // Until main has said where the chat works, nothing is picked and nothing can be turned on.
    if (screen.queryByRole('radio', { name: en.machineThisPc, checked: true }) === null) expect(screen.getByRole('button', { name: en.godOn })).toBeDisabled();
    await placed();
    await user.click(await screen.findByRole('radio', { name: 'Home server' }));
    expect(await screen.findByText(en.godPlaceReady)).toBeInTheDocument();
    expect(screen.getByText(en.godMayThere1)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: en.godOn }));
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    const calls = invoke.mock.calls.filter(([channel]) => channel === 'machine.setForThread' || channel === 'godMode.enable');
    // The chat goes there first: main turns it on only where the chat works.
    expect(calls.map(([channel]) => channel)).toEqual(['machine.setForThread', 'godMode.enable']);
    expect(calls[1]?.[1]).toMatchObject({ target: { kind: 'machine', machineId: server.data.id } });
  });

  it('puts the chat back when it did not turn on there', async () => {
    const { bridge, invoke } = bridgeWith({ fail: { 'godMode.enable': 'NO_PROGRAMS_THERE' } });
    await bridge.invoke('machine.add', SERVER as never);
    const user = userEvent.setup();
    render(<GodModeScreen bridge={bridge} threadId={T} botId={null} onClose={() => undefined} />);
    await placed();
    await user.click(await screen.findByRole('radio', { name: 'Home server' }));
    await user.type(screen.getByRole('textbox', { name: PHRASE }), `${en.godPhrase}{Enter}`);
    expect(await screen.findByRole('alert')).toHaveTextContent(en.godErrNoPrograms);
    expect(invoke.mock.calls.filter(([channel]) => channel === 'machine.setForThread').at(-1)?.[1]).toMatchObject({ machineId: null });
  });

  it('a Windows server is shown as not possible yet, with its reason', async () => {
    const { bridge } = bridgeWith();
    await bridge.invoke('machine.add', { draft: { ...SERVER.draft, name: 'Office PC', os: 'windows' } } as never);
    render(<GodModeScreen bridge={bridge} threadId={T} botId={null} onClose={() => undefined} />);
    expect(await screen.findByRole('radio', { name: 'Office PC' })).toBeDisabled();
    expect(screen.getByText(en.machineWindowsServerLater)).toBeInTheDocument();
  });

  it('starts the goal with the number of tries as soon as it is on', async () => {
    const { user, invoke, onClose } = renderScreen(null, { threads: [{ id: T, title: 'Trip', createdAt: '2026-12-24T10:00:00.000Z', updatedAt: '2026-12-24T10:00:00.000Z' }] });
    await placed();
    expect(screen.queryByRole('combobox', { name: en.godTries })).toBeNull();
    await user.type(screen.getByRole('textbox', { name: en.godGoal }), 'Plan my week');
    const tries = screen.getByRole('combobox', { name: en.godTries });
    expect(tries).toHaveDisplayValue('10 tries');
    await user.selectOptions(tries, en.godTriesNoLimit);
    await user.click(screen.getByRole('radio', { name: en.godWindow4320 }));
    expect(screen.getByText(en.godLongHint)).toBeInTheDocument();
    await user.type(screen.getByRole('textbox', { name: PHRASE }), `${en.godPhrase}{Enter}`);
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(invoke).toHaveBeenCalledWith('godMode.enable', expect.objectContaining({ minutes: 4320 }));
    expect(invoke).toHaveBeenCalledWith('job.start', { threadId: T, goal: 'Plan my week', persist: true, tries: 'no_limit' });
  });

  it('says when it is on but the goal did not start, and a key in the goal goes only with a yes', async () => {
    const { user, invoke, onClose } = renderScreen(null, { threads: [{ id: T, title: 'Trip', createdAt: '2026-12-24T10:00:00.000Z', updatedAt: '2026-12-24T10:00:00.000Z' }] });
    await placed();
    await user.type(screen.getByRole('textbox', { name: en.godGoal }), `Use ghp_${'a1B2'.repeat(9)} to push`);
    await user.type(screen.getByRole('textbox', { name: PHRASE }), `${en.godPhrase}{Enter}`);
    expect(await screen.findByRole('heading', { level: 1, name: en.godOnTitle })).toHaveFocus();
    expect(onClose).not.toHaveBeenCalled();
    await user.click(screen.getByRole('button', { name: en.godSendAsIs }));
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(invoke).toHaveBeenLastCalledWith('job.start', expect.objectContaining({ secretOk: true }));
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
    expect(bar).toHaveTextContent(/SAR\s25 of SAR\s100 spent/);
    await userEvent.setup().click(screen.getByRole('button', { name: en.godBarStop }));
    expect(invoke).toHaveBeenCalledWith('godMode.stop', {});
    await waitFor(() => expect(screen.queryByRole('status')).toBeNull());
  });

  it('paused is announced once and Carry on calls confirm', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const { invoke } = renderBar({ godSessions: [{ ...session(60), target: { kind: 'pc' }, status: 'paused', waiting: 0 }] });
    const bar = await screen.findByRole('status');
    expect(bar).toHaveTextContent(en.godPaused);
    const said = vi.fn();
    const watch = new MutationObserver(said);
    watch.observe(bar, { childList: true, characterData: true, subtree: true });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(GOD_POLL_MS * 3);
    });
    expect(said).not.toHaveBeenCalled();
    watch.disconnect();
    await userEvent.setup({ advanceTimers: vi.advanceTimersByTime }).click(screen.getByRole('button', { name: en.godCarryOn }));
    expect(invoke).toHaveBeenCalledWith('godMode.confirm', { id: 'g1' });
    expect(await screen.findByText(en.godBarOn)).toBeInTheDocument();
    expect(screen.queryByText(en.godPaused)).toBeNull();
  });

  it('says where it works and how many steps wait; the seconds are not called out', async () => {
    renderBar({ godSessions: [{ ...session(60), target: { kind: 'pc' }, status: 'on', waiting: 2 }] });
    const bar = await screen.findByRole('status');
    expect(bar).toHaveTextContent(en.godPlaceOn.replace('{place}', en.godThisPc));
    expect(bar).toHaveTextContent('2 steps wait for you');
    expect(within(bar).getByRole('timer')).toHaveAttribute('aria-live', 'off');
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
      await vi.advanceTimersByTimeAsync(GOD_POLL_MS);
    });
    await waitFor(() => expect(screen.queryByRole('status')).toBeNull());
  });
});
