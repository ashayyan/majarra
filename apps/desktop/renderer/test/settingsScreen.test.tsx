import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { BridgeChannel, MajarraBridge, NotificationSettingsView } from '../src/bridge';
import { I18nProvider, type Locale } from '../src/i18n';
import { SettingsScreen } from '../src/settings/SettingsScreen';
import { NotificationsSection } from '../src/settings/NotificationsSection';
import { readNotifications } from '../src/settings/notifications';
import { createMockBridge } from '../src/mockBridge';
import ar from '../src/i18n/ar.json';
import en from '../src/i18n/en.json';

const WORDS = { ar, en } as const;

function setup(locale: Locale = 'en', notifications?: NotificationSettingsView) {
  const mock = createMockBridge(notifications ? { notifications } : {});
  const invoke = vi.fn((channel: BridgeChannel, payload: unknown) => mock.invoke(channel, payload as never));
  const bridge: MajarraBridge = { channels: mock.channels, invoke: invoke as MajarraBridge['invoke'] };
  const onClose = vi.fn();
  render(
    <I18nProvider locale={locale}>
      <SettingsScreen bridge={bridge} onClose={onClose} />
    </I18nProvider>,
  );
  return { invoke, onClose, user: userEvent.setup() };
}

const lastSaved = (invoke: ReturnType<typeof vi.fn>) =>
  invoke.mock.calls.filter(([channel]) => channel === 'settings.setNotifications').at(-1)?.[1] as NotificationSettingsView | undefined;

describe('P12-F3 settings screen', () => {
  for (const locale of ['en', 'ar'] as const) {
    it(`gathers language, notifications and the other settings (${locale})`, async () => {
      const t = WORDS[locale];
      setup(locale);
      expect(screen.getByRole('heading', { level: 2, name: t.settingsTitle })).toHaveFocus();
      expect(screen.getByRole('group', { name: t.language })).toBeInTheDocument();
      const notify = await screen.findByRole('region', { name: t.notifyTitle });
      for (const key of ['notifyJobs', 'notifyFollowUps', 'notifyOffers', 'notifyBrief'] as const) {
        expect(within(notify).getByRole('switch', { name: t[key] })).toBeChecked();
      }
      expect(within(notify).getByRole('switch', { name: t.notifyQuiet })).not.toBeChecked();
      expect(screen.queryByRole('region', { name: t.botToBotTitle })).toBeNull();
      fireEvent.click(screen.getByRole('tab', { name: t.settingsGroupBots }));
      expect(await screen.findByRole('region', { name: t.botToBotTitle })).toBeInTheDocument();
    });
  }

  it('switches to light mode from General when the app passes its theme', async () => {
    const onToggleTheme = vi.fn();
    render(
      <I18nProvider locale="en">
        <SettingsScreen bridge={createMockBridge()} onClose={vi.fn()} theme="dark" onToggleTheme={onToggleTheme} />
      </I18nProvider>,
    );
    const toggle = screen.getByRole('switch', { name: en.lightMode });
    expect(toggle).not.toBeChecked();
    await userEvent.setup().click(toggle);
    expect(onToggleTheme).toHaveBeenCalledTimes(1);
  });

  it('sets Hijri dates for the usage screen from General, kept on this device', async () => {
    const { user } = setup('ar');
    const hijri = screen.getByRole('switch', { name: ar.usageHijri });
    expect(hijri).not.toBeChecked();
    expect(hijri).toHaveAccessibleDescription(ar.settingsHijriHint);
    await user.click(hijri);
    expect(hijri).toBeChecked();
    expect(window.localStorage.getItem('majarra.calendar')).toBe('hijri');
    await user.click(hijri);
    expect(window.localStorage.getItem('majarra.calendar')).toBe('gregory');
    window.localStorage.clear();
  });

  it('shows one group at a time in a tab list that arrows walk in the reading direction', async () => {
    const { user } = setup('ar');
    const tabs = screen.getAllByRole('tab');
    expect(screen.getByRole('tablist', { name: ar.settingsGroups })).toBeInTheDocument();
    expect(tabs.map((tab) => tab.textContent)).toEqual([ar.settingsGroupGeneral, ar.settingsGroupBots, ar.settingsGroupAccounts, ar.settingsGroupReach, ar.settingsGroupAdvanced]);
    expect(tabs[0]).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByRole('tabpanel', { name: ar.settingsGroupGeneral })).toBeInTheDocument();
    tabs[0]?.focus();
    await user.keyboard('{ArrowLeft}');
    expect(screen.getByRole('tab', { name: ar.settingsGroupBots })).toHaveFocus();
    expect(screen.getByRole('tab', { name: ar.settingsGroupBots })).toHaveAttribute('aria-selected', 'true');
    expect(screen.queryByRole('region', { name: ar.notifyTitle })).toBeNull();
    await user.keyboard('{End}');
    expect(screen.getByRole('tab', { name: ar.settingsGroupAdvanced })).toHaveFocus();
    await user.keyboard('{ArrowLeft}');
    expect(screen.getByRole('tab', { name: ar.settingsGroupGeneral })).toHaveFocus();
    await user.keyboard('{ArrowRight}');
    expect(screen.getByRole('tab', { name: ar.settingsGroupAdvanced })).toHaveFocus();
    await user.keyboard('{Home}');
    expect(screen.getByRole('tab', { name: ar.settingsGroupGeneral })).toHaveAttribute('aria-selected', 'true');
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
    const { invoke } = setup('en', { jobs: true, followUps: true, offers: true, brief: true, quiet: { from: '22:00', to: '07:00' } });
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
      <I18nProvider locale="en">
        <NotificationsSection bridge={bridge} />
      </I18nProvider>,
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
