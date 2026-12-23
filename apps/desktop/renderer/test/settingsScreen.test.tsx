import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { BridgeChannel, MajarraBridge, NotificationSettingsView } from '../src/bridge';
import { SettingsScreen } from '../src/settings/SettingsScreen';
import { NotificationsSection } from '../src/settings/NotificationsSection';
import { readNotifications } from '../src/settings/notifications';
import { createMockBridge } from '../src/mockBridge';
import en from '../src/i18n/en.json';

function setup(notifications?: NotificationSettingsView) {
  const mock = createMockBridge(notifications ? { notifications } : {});
  const invoke = vi.fn((channel: BridgeChannel, payload: unknown) => mock.invoke(channel, payload as never));
  const bridge: MajarraBridge = { channels: mock.channels, invoke: invoke as MajarraBridge['invoke'] };
  const onClose = vi.fn();
  render(<SettingsScreen bridge={bridge} onClose={onClose} />);
  return { invoke, onClose, user: userEvent.setup() };
}

const lastSaved = (invoke: ReturnType<typeof vi.fn>) =>
  invoke.mock.calls.filter(([channel]) => channel === 'settings.setNotifications').at(-1)?.[1] as NotificationSettingsView | undefined;

describe('P12-F3 settings screen', () => {
  it('gathers notifications and the other settings', async () => {
    setup();
    expect(screen.getByRole('heading', { level: 2, name: en.settingsTitle })).toHaveFocus();
    expect(screen.getByRole('region', { name: en.settingsLook })).toBeInTheDocument();
    const notify = await screen.findByRole('region', { name: en.notifyTitle });
    for (const key of ['notifyJobs', 'notifyFollowUps', 'notifyOffers', 'notifyBrief'] as const) {
      expect(within(notify).getByRole('switch', { name: en[key] })).toBeChecked();
    }
    expect(within(notify).getByRole('switch', { name: en.notifyQuiet })).not.toBeChecked();
    expect(screen.queryByRole('region', { name: en.botToBotTitle })).toBeNull();
    fireEvent.click(screen.getByRole('tab', { name: en.settingsGroupBots }));
    expect(await screen.findByRole('region', { name: en.botToBotTitle })).toBeInTheDocument();
  });

  it('sets Hijri dates for the usage screen from General, kept on this device', async () => {
    const { user } = setup();
    const hijri = screen.getByRole('switch', { name: en.usageHijri });
    expect(hijri).not.toBeChecked();
    expect(hijri).toHaveAccessibleDescription(en.settingsHijriHint);
    await user.click(hijri);
    expect(hijri).toBeChecked();
    expect(window.localStorage.getItem('majarra.calendar')).toBe('hijri');
    await user.click(hijri);
    expect(window.localStorage.getItem('majarra.calendar')).toBe('gregory');
    window.localStorage.clear();
  });

  it('shows one group at a time in a tab list that arrows walk in the reading direction', async () => {
    const { user } = setup();
    const tabs = screen.getAllByRole('tab');
    expect(screen.getByRole('tablist', { name: en.settingsGroups })).toBeInTheDocument();
    expect(tabs.map((tab) => tab.textContent)).toEqual([en.settingsGroupGeneral, en.settingsGroupBots, en.settingsGroupAccounts, en.settingsGroupReach, en.settingsGroupAdvanced]);
    expect(tabs[0]).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByRole('tabpanel', { name: en.settingsGroupGeneral })).toBeInTheDocument();
    tabs[0]?.focus();
    await user.keyboard('{ArrowRight}');
    expect(screen.getByRole('tab', { name: en.settingsGroupBots })).toHaveFocus();
    expect(screen.getByRole('tab', { name: en.settingsGroupBots })).toHaveAttribute('aria-selected', 'true');
    expect(screen.queryByRole('region', { name: en.notifyTitle })).toBeNull();
    await user.keyboard('{End}');
    expect(screen.getByRole('tab', { name: en.settingsGroupAdvanced })).toHaveFocus();
    await user.keyboard('{ArrowRight}');
    expect(screen.getByRole('tab', { name: en.settingsGroupGeneral })).toHaveFocus();
    await user.keyboard('{ArrowLeft}');
    expect(screen.getByRole('tab', { name: en.settingsGroupAdvanced })).toHaveFocus();
    await user.keyboard('{Home}');
    expect(screen.getByRole('tab', { name: en.settingsGroupGeneral })).toHaveAttribute('aria-selected', 'true');
    expect(screen.getAllByRole('tab').filter((tab) => tab.tabIndex === 0)).toHaveLength(1);
  });

  it('puts the phone and chat apps together, with their steps folded once set up', async () => {
    const { user } = setup();
    await user.click(screen.getByRole('tab', { name: en.settingsGroupReach }));
    const panel = screen.getByRole('tabpanel', { name: en.settingsGroupReach });
    expect(await within(panel).findByRole('region', { name: en.phoneTitle })).toBeInTheDocument();
    expect(await within(panel).findByRole('region', { name: en.telegramTitle })).toBeInTheDocument();
    expect(await within(panel).findByRole('region', { name: en.slackTitle })).toBeInTheDocument();
    const telegram = within(panel).getByRole('region', { name: en.telegramTitle });
    expect(within(telegram).getByText(en.setupSteps).closest('details')).toHaveAttribute('open');
  });

  it('keeps a half-typed draft when the person visits another group and comes back', async () => {
    const { user } = setup();
    await user.click(screen.getByRole('tab', { name: en.settingsGroupAdvanced }));
    const panel = screen.getByRole('tabpanel', { name: en.settingsGroupAdvanced });
    const modelBox = async () => {
      const box = (await within(panel).findAllByLabelText(en.modelApiModelLabel))[0];
      if (!box) throw new Error('no model box in Advanced');
      return box;
    };
    await user.clear(await modelBox());
    await user.type(await modelBox(), 'my-draft-model');
    await user.click(screen.getByRole('tab', { name: en.settingsGroupGeneral }));
    expect(panel).not.toBeVisible();
    await user.click(screen.getByRole('tab', { name: en.settingsGroupAdvanced }));
    expect(await modelBox()).toHaveValue('my-draft-model');
  });

  it('turns one kind off and saves at once', async () => {
    const { invoke, user } = setup();
    const notify = await screen.findByRole('region', { name: en.notifyTitle });
    await user.click(within(notify).getByRole('switch', { name: en.notifyOffers }));
    await waitFor(() => expect(lastSaved(invoke)).toEqual({ jobs: true, followUps: true, offers: false, brief: true, quiet: null }));
    expect(within(notify).getByRole('switch', { name: en.notifyOffers })).not.toBeChecked();
  });

  it('sets quiet hours from 22:00 to 07:00 and changes them', async () => {
    const { invoke, user } = setup();
    const notify = await screen.findByRole('region', { name: en.notifyTitle });
    await user.click(within(notify).getByRole('switch', { name: en.notifyQuiet }));
    await waitFor(() => expect(lastSaved(invoke)?.quiet).toEqual({ from: '22:00', to: '07:00' }));
    fireEvent.change(await within(notify).findByLabelText(en.notifyQuietFrom), { target: { value: '23:30' } });
    await waitFor(() => expect(lastSaved(invoke)?.quiet).toEqual({ from: '23:30', to: '07:00' }));
  });

  it('refuses quiet hours that start and end at the same time, without saving', async () => {
    const { invoke } = setup({ jobs: true, followUps: true, offers: true, brief: true, quiet: { from: '22:00', to: '07:00' } });
    const notify = await screen.findByRole('region', { name: en.notifyTitle });
    const before = invoke.mock.calls.length;
    fireEvent.change(within(notify).getByLabelText(en.notifyQuietTo), { target: { value: '22:00' } });
    expect(await within(notify).findByRole('alert')).toHaveTextContent(en.notifyQuietInvalid);
    expect(invoke.mock.calls.slice(before).some(([c]) => c === 'settings.setNotifications')).toBe(false);
  });

  it('hides the groups not chosen, though the panel style lays them out as flex', () => {
    const css = readFileSync(join(process.cwd(), 'src/styles/connections.css'), 'utf8');
    expect(css).toMatch(/\.group-panel\[hidden\]\s*\{\s*display:\s*none;/);
  });

  it('goes back on Esc', async () => {
    const { onClose, user } = setup();
    await user.keyboard('{Escape}');
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('leaves the notifications section out where main has no such setting', async () => {
    const mock = createMockBridge();
    const bridge: MajarraBridge = { channels: mock.channels.filter((c) => c !== 'settings.getNotifications'), invoke: mock.invoke };
    render(
      <NotificationsSection bridge={bridge} />,
    );
    await waitFor(() => expect(screen.queryByRole('region', { name: en.notifyTitle })).toBeNull());
  });

  it('reads only well-formed answers', () => {
    const good = { jobs: true, followUps: false, offers: true, brief: true, quiet: { from: '22:00', to: '07:00' } };
    expect(readNotifications(good)).toEqual(good);
    expect(readNotifications({ ...good, extra: 1 })).toBeNull();
    expect(readNotifications({ ...good, quiet: { from: '25:00', to: '07:00' } })).toBeNull();
    expect(readNotifications({ ...good, jobs: 'yes' })).toBeNull();
  });
});
