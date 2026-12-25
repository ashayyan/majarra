import { describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { BackgroundSettingsView, BridgeChannel, MajarraBridge } from '../src/bridge';
import { BackgroundSection } from '../src/settings/BackgroundSection';
import { SettingsScreen } from '../src/settings/SettingsScreen';
import { readBackground } from '../src/settings/background';
import { createMockBridge } from '../src/mockBridge';
import en from '../src/i18n/en.json';

/** P5-B6: keep working when the window is closed, and start with the computer, in the background. */
function setup(background?: BackgroundSettingsView, fail = false) {
  const mock = createMockBridge(background ? { background } : {});
  const invoke = vi.fn((channel: BridgeChannel, payload: unknown) =>
    fail && channel === 'settings.setBackground'
      ? Promise.resolve({ ok: false, error: { code: 'INTERNAL', message: 'no' } })
      : mock.invoke(channel, payload as never),
  );
  const bridge: MajarraBridge = { channels: mock.channels, invoke: invoke as MajarraBridge['invoke'] };
  render(
    <BackgroundSection bridge={bridge} />,
  );
  return { invoke, user: userEvent.setup() };
}

const saved = (invoke: ReturnType<typeof vi.fn>) =>
  invoke.mock.calls.filter(([channel]) => channel === 'settings.setBackground').map(([, payload]) => payload as unknown);

describe('P5-B6 background section', () => {
  it('starts with both switches off, says what keeping working means, and waits for the first switch', async () => {
    setup();
    const region = await screen.findByRole('region', { name: en.backgroundTitle });
    expect(within(region).getByRole('switch', { name: en.backgroundKeepWorking })).not.toBeChecked();
    const start = within(region).getByRole('switch', { name: en.backgroundStartWindows });
    expect(start).not.toBeChecked();
    expect(start).toBeDisabled();
    expect(within(region).getByText(en.backgroundStartNeedsKeep)).toBeInTheDocument();
    expect(within(region).getByText(en.backgroundNote)).toBeInTheDocument();
    expect(within(region).getByText(en.backgroundAwakeNote)).toBeInTheDocument();
  });

  it('turns keeping working on, then starting with Windows', async () => {
    const { invoke, user } = setup();
    const region = await screen.findByRole('region', { name: en.backgroundTitle });
    await user.click(within(region).getByRole('switch', { name: en.backgroundKeepWorking }));
    const start = within(region).getByRole('switch', { name: en.backgroundStartWindows });
    await waitFor(() => expect(start).toBeEnabled());
    expect(within(region).getByRole('switch', { name: en.backgroundKeepWorking })).toBeChecked();
    await user.click(start);
    await waitFor(() => expect(start).toBeChecked());
    expect(saved(invoke)).toEqual([
      { keepWorking: true, startAtLogin: false },
      { keepWorking: true, startAtLogin: true },
    ]);
  });

  it('turning keeping working off takes starting with the computer with it', async () => {
    const { invoke, user } = setup({ keepWorking: true, startAtLogin: true, loginItem: 'windows' });
    const region = await screen.findByRole('region', { name: en.backgroundTitle });
    expect(within(region).getByRole('switch', { name: en.backgroundStartWindows })).toBeChecked();
    await user.click(within(region).getByRole('switch', { name: en.backgroundKeepWorking }));
    await waitFor(() => expect(within(region).getByRole('switch', { name: en.backgroundStartWindows })).not.toBeChecked());
    expect(saved(invoke).at(-1)).toEqual({ keepWorking: false, startAtLogin: false });
  });

  it('names the Mac on a Mac', async () => {
    setup({ keepWorking: true, startAtLogin: false, loginItem: 'mac' });
    const region = await screen.findByRole('region', { name: en.backgroundTitle });
    expect(within(region).getByRole('switch', { name: en.backgroundStartMac })).toBeEnabled();
  });

  it('says plainly where this computer cannot start Majarra by itself', async () => {
    const view = setup({ keepWorking: true, startAtLogin: false, loginItem: 'none' });
    const region = await screen.findByRole('region', { name: en.backgroundTitle });
    expect(within(region).getByRole('switch', { name: en.backgroundStartOther })).toBeDisabled();
    expect(within(region).getByText(en.backgroundStartUnavailable)).toBeInTheDocument();
    expect(within(region).queryByText(en.backgroundStartNeedsKeep)).toBeNull();
    expect(view.invoke).not.toHaveBeenCalledWith('settings.setBackground', expect.anything());
    cleanup();
  });

  it('says when a change could not be saved', async () => {
    const { user } = setup(undefined, true);
    const region = await screen.findByRole('region', { name: en.backgroundTitle });
    await user.click(within(region).getByRole('switch', { name: en.backgroundKeepWorking }));
    expect(await within(region).findByRole('alert')).toHaveTextContent(en.backgroundSaveFailed);
    expect(within(region).getByRole('switch', { name: en.backgroundKeepWorking })).not.toBeChecked();
  });

  it('is part of the settings screen', async () => {
    const mock = createMockBridge();
    render(
      <SettingsScreen bridge={mock} onClose={() => undefined} />,
    );
    expect(await screen.findByRole('region', { name: en.backgroundTitle })).toBeInTheDocument();
  });

  it('is left out where main has no such setting', async () => {
    const mock = createMockBridge();
    const bridge: MajarraBridge = { channels: mock.channels.filter((c) => c !== 'settings.getBackground'), invoke: mock.invoke };
    render(
      <BackgroundSection bridge={bridge} />,
    );
    await waitFor(() => expect(screen.queryByRole('region', { name: en.backgroundTitle })).toBeNull());
  });

  it('reads only well-formed answers', () => {
    const good = { keepWorking: true, startAtLogin: false, loginItem: 'windows' };
    expect(readBackground(good)).toEqual(good);
    expect(readBackground({ ...good, extra: 1 })).toBeNull();
    expect(readBackground({ ...good, loginItem: 'linux' })).toBeNull();
    expect(readBackground({ ...good, keepWorking: 'yes' })).toBeNull();
    expect(readBackground(null)).toBeNull();
  });
});
