import { describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { BackgroundSettingsView, BridgeChannel, MajarraBridge } from '../src/bridge';
import { I18nProvider, type Locale } from '../src/i18n';
import { BackgroundSection } from '../src/settings/BackgroundSection';
import { SettingsScreen } from '../src/settings/SettingsScreen';
import { readBackground } from '../src/settings/background';
import { createMockBridge } from '../src/mockBridge';
import ar from '../src/i18n/ar.json';
import en from '../src/i18n/en.json';

/** P5-B6: keep working when the window is closed, and start with the computer, in the background. */
const WORDS = { ar, en } as const;

function setup(locale: Locale = 'en', background?: BackgroundSettingsView, fail = false) {
  const mock = createMockBridge(background ? { background } : {});
  const invoke = vi.fn((channel: BridgeChannel, payload: unknown) =>
    fail && channel === 'settings.setBackground'
      ? Promise.resolve({ ok: false, error: { code: 'INTERNAL', message: 'no' } })
      : mock.invoke(channel, payload as never),
  );
  const bridge: MajarraBridge = { channels: mock.channels, invoke: invoke as MajarraBridge['invoke'] };
  render(
    <I18nProvider locale={locale}>
      <BackgroundSection bridge={bridge} />
    </I18nProvider>,
  );
  return { invoke, user: userEvent.setup() };
}

const saved = (invoke: ReturnType<typeof vi.fn>) =>
  invoke.mock.calls.filter(([channel]) => channel === 'settings.setBackground').map(([, payload]) => payload as unknown);

describe('P5-B6 background section', () => {
  for (const locale of ['en', 'ar'] as const) {
    it(`starts with both switches off, says what keeping working means, and waits for the first switch (${locale})`, async () => {
      const t = WORDS[locale];
      setup(locale);
      const region = await screen.findByRole('region', { name: t.backgroundTitle });
      expect(within(region).getByRole('checkbox', { name: t.backgroundKeepWorking })).not.toBeChecked();
      const start = within(region).getByRole('checkbox', { name: t.backgroundStartWindows });
      expect(start).not.toBeChecked();
      expect(start).toBeDisabled();
      expect(within(region).getByText(t.backgroundStartNeedsKeep)).toBeInTheDocument();
      expect(within(region).getByText(t.backgroundNote)).toBeInTheDocument();
      expect(within(region).getByText(t.backgroundAwakeNote)).toBeInTheDocument();
    });

    it(`turns keeping working on, then starting with Windows (${locale})`, async () => {
      const t = WORDS[locale];
      const { invoke, user } = setup(locale);
      const region = await screen.findByRole('region', { name: t.backgroundTitle });
      await user.click(within(region).getByRole('checkbox', { name: t.backgroundKeepWorking }));
      const start = within(region).getByRole('checkbox', { name: t.backgroundStartWindows });
      await waitFor(() => expect(start).toBeEnabled());
      expect(within(region).getByRole('checkbox', { name: t.backgroundKeepWorking })).toBeChecked();
      await user.click(start);
      await waitFor(() => expect(start).toBeChecked());
      expect(saved(invoke)).toEqual([
        { keepWorking: true, startAtLogin: false },
        { keepWorking: true, startAtLogin: true },
      ]);
    });
  }

  it('turning keeping working off takes starting with the computer with it', async () => {
    const { invoke, user } = setup('en', { keepWorking: true, startAtLogin: true, loginItem: 'windows' });
    const region = await screen.findByRole('region', { name: en.backgroundTitle });
    expect(within(region).getByRole('checkbox', { name: en.backgroundStartWindows })).toBeChecked();
    await user.click(within(region).getByRole('checkbox', { name: en.backgroundKeepWorking }));
    await waitFor(() => expect(within(region).getByRole('checkbox', { name: en.backgroundStartWindows })).not.toBeChecked());
    expect(saved(invoke).at(-1)).toEqual({ keepWorking: false, startAtLogin: false });
  });

  it('names the Mac on a Mac', async () => {
    setup('ar', { keepWorking: true, startAtLogin: false, loginItem: 'mac' });
    const region = await screen.findByRole('region', { name: ar.backgroundTitle });
    expect(within(region).getByRole('checkbox', { name: ar.backgroundStartMac })).toBeEnabled();
  });

  it('says plainly where this computer cannot start Majarra by itself', async () => {
    for (const locale of ['en', 'ar'] as const) {
      const t = WORDS[locale];
      const view = setup(locale, { keepWorking: true, startAtLogin: false, loginItem: 'none' });
      const region = await screen.findByRole('region', { name: t.backgroundTitle });
      expect(within(region).getByRole('checkbox', { name: t.backgroundStartOther })).toBeDisabled();
      expect(within(region).getByText(t.backgroundStartUnavailable)).toBeInTheDocument();
      expect(within(region).queryByText(t.backgroundStartNeedsKeep)).toBeNull();
      expect(view.invoke).not.toHaveBeenCalledWith('settings.setBackground', expect.anything());
      cleanup();
    }
  });

  it('says when a change could not be saved', async () => {
    const { user } = setup('en', undefined, true);
    const region = await screen.findByRole('region', { name: en.backgroundTitle });
    await user.click(within(region).getByRole('checkbox', { name: en.backgroundKeepWorking }));
    expect(await within(region).findByRole('alert')).toHaveTextContent(en.backgroundSaveFailed);
    expect(within(region).getByRole('checkbox', { name: en.backgroundKeepWorking })).not.toBeChecked();
  });

  it('is part of the settings screen', async () => {
    const mock = createMockBridge();
    render(
      <I18nProvider locale="en">
        <SettingsScreen bridge={mock} onClose={() => undefined} />
      </I18nProvider>,
    );
    expect(await screen.findByRole('region', { name: en.backgroundTitle })).toBeInTheDocument();
  });

  it('is left out where main has no such setting', async () => {
    const mock = createMockBridge();
    const bridge: MajarraBridge = { channels: mock.channels.filter((c) => c !== 'settings.getBackground'), invoke: mock.invoke };
    render(
      <I18nProvider locale="en">
        <BackgroundSection bridge={bridge} />
      </I18nProvider>,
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
