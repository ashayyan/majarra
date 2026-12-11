/** P11-B10: the PC apps a bot may use, start and stop, and the bar with Stop. */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { I18nProvider } from '../src/i18n';
import { createMockBridge, SAMPLE_BOTS, type MockBridgeOptions } from '../src/mockBridge';
import type { BridgeChannel, MajarraBridge } from '../src/bridge';
import { PcAppsSection } from '../src/pc/PcAppsSection';
import { PC_BAR_POLL_MS, PcBar } from '../src/pc/PcBar';
import { pcAppName, readBotPcApps, readPcView } from '../src/pc/api';
import en from '../src/i18n/en.json';

const BOT = SAMPLE_BOTS[0]?.id ?? '';

function bridgeWith(opts: MockBridgeOptions = {}) {
  const mock = createMockBridge({ bots: SAMPLE_BOTS, ...opts });
  const invoke = vi.fn((channel: BridgeChannel, payload: unknown) => mock.invoke(channel, payload as never));
  const bridge: MajarraBridge = { ...mock, channels: mock.channels, invoke: invoke as MajarraBridge['invoke'] };
  return { bridge, invoke };
}

afterEach(() => vi.useRealTimers());

describe('pc api readers', () => {
  it('keeps the program file and refuses anything else', () => {
    expect(pcAppName('C:\\Apps\\Spotify.EXE')).toBe('spotify.exe');
    expect(pcAppName('spotify')).toBeNull();
    expect(readPcView({ ready: false, active: [BOT] })).toEqual({ ready: false, active: [BOT] });
    expect(readPcView({ ready: false, active: [7] })).toBeNull();
    expect(readBotPcApps({ botId: BOT, apps: ['spotify.exe'] })).toEqual({ botId: BOT, apps: ['spotify.exe'] });
    expect(readBotPcApps({ botId: BOT, apps: ['Spotify.exe'] })).toBeNull();
  });
});

describe('PcAppsSection', () => {
  const renderSection = (opts: MockBridgeOptions = {}) => {
    const b = bridgeWith(opts);
    render(
      <I18nProvider locale="en">
        <form onSubmit={(e) => e.preventDefault()}>
          <PcAppsSection bridge={b.bridge} botId={BOT} />
        </form>
      </I18nProvider>,
    );
    return { ...b, user: userEvent.setup() };
  };

  it('starts with no apps and says it cannot control this PC yet', async () => {
    renderSection();
    expect(await screen.findByText(en.pcNone)).toBeInTheDocument();
    expect(screen.getByText(en.pcNotReady)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: en.pcStart })).toHaveAttribute('aria-disabled', 'true');
  });

  it('adds an app by its program file with Enter, removes it, and refuses a bad name', async () => {
    const { user, invoke } = renderSection();
    const input = await screen.findByLabelText(en.pcAddLabel);
    await user.type(input, 'C:\\Apps\\Spotify.exe{Enter}');
    expect(await screen.findByText('spotify.exe')).toBeInTheDocument();
    expect(input).toHaveValue('');
    expect(invoke).toHaveBeenCalledWith('pc.setApps', { botId: BOT, apps: ['spotify.exe'] });
    await user.type(input, 'notes');
    await user.click(screen.getByRole('button', { name: en.pcAdd }));
    expect(screen.getByRole('alert')).toHaveTextContent(en.pcBadName);
    await user.click(screen.getByRole('button', { name: `${en.pcRemove} spotify.exe` }));
    expect(await screen.findByText(en.pcNone)).toBeInTheDocument();
  });

  it('starts and stops control for this bot', async () => {
    const { user, invoke } = renderSection({ pcApps: { [BOT]: ['spotify.exe'] } });
    await user.click(await screen.findByRole('button', { name: en.pcStart }));
    expect(invoke).toHaveBeenCalledWith('pc.start', { botId: BOT });
    await user.click(await screen.findByRole('button', { name: en.pcStop }));
    expect(invoke).toHaveBeenCalledWith('pc.stop', { botId: BOT });
    expect(await screen.findByRole('button', { name: en.pcStart })).toBeInTheDocument();
  });
});

describe('PcBar', () => {
  const renderBar = (opts: MockBridgeOptions = {}) => {
    const b = bridgeWith(opts);
    render(
      <I18nProvider locale="en">
        <PcBar bridge={b.bridge} />
      </I18nProvider>,
    );
    return b;
  };

  it('draws nothing while no bot holds control', async () => {
    const { invoke } = renderBar();
    await waitFor(() => expect(invoke).toHaveBeenCalledWith('pc.get', {}));
    expect(screen.queryByRole('status')).toBeNull();
  });

  it('shows while a bot holds control, and Stop ends it for every bot', async () => {
    const { invoke } = renderBar({ pcApps: { [BOT]: ['spotify.exe'] }, pcActive: [BOT] });
    const bar = await screen.findByRole('status');
    expect(bar).toHaveTextContent(en.pcBarOne);
    await userEvent.setup().click(screen.getByRole('button', { name: en.pcBarStop }));
    expect(invoke).toHaveBeenCalledWith('pc.stop', {});
    await waitFor(() => expect(screen.queryByRole('status')).toBeNull());
  });

  it('notices a stop made elsewhere, such as the kill switch', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const { bridge } = renderBar({ pcApps: { [BOT]: ['spotify.exe'] }, pcActive: [BOT] });
    expect(await screen.findByRole('status')).toBeInTheDocument();
    await bridge.invoke('run.stopAll', {});
    await act(async () => {
      await vi.advanceTimersByTimeAsync(PC_BAR_POLL_MS);
    });
    await waitFor(() => expect(screen.queryByRole('status')).toBeNull());
  });
});
