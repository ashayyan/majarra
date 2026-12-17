import { describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { BridgeChannel, MajarraBridge } from '../src/bridge';
import { I18nProvider, type Locale } from '../src/i18n';
import { UpdatesSection } from '../src/settings/UpdatesSection';
import { readUpdateStatus } from '../src/settings/updates';
import { createMockBridge, type MockBridgeOptions } from '../src/mockBridge';
import ar from '../src/i18n/ar.json';
import en from '../src/i18n/en.json';

const WORDS = { ar, en } as const;

function setup(updates: MockBridgeOptions['updates'] = {}, locale: Locale = 'en') {
  const mock = createMockBridge({ updates });
  const invoke = vi.fn((channel: BridgeChannel, payload: unknown) => mock.invoke(channel, payload as never));
  const bridge: MajarraBridge = { channels: mock.channels, invoke: invoke as MajarraBridge['invoke'] };
  render(
    <I18nProvider locale={locale}>
      <UpdatesSection bridge={bridge} />
    </I18nProvider>,
  );
  return { invoke, user: userEvent.setup() };
}

const calls = (invoke: ReturnType<typeof vi.fn>, channel: string) => invoke.mock.calls.filter(([c]) => c === channel);

describe('P5-B3 settings: updates', () => {
  for (const locale of ['en', 'ar'] as const) {
    it(`is off by default and shows this build's version (${locale})`, async () => {
      const t = WORDS[locale];
      const { invoke } = setup({}, locale);
      const section = await screen.findByRole('region', { name: t.updatesTitle });
      expect(within(section).getByRole('switch', { name: t.updatesCheck })).not.toBeChecked();
      expect(within(section).getByText(t.updatesVersion.replace('{version}', '0.1.0'))).toBeInTheDocument();
      expect(within(section).queryByRole('button', { name: t.updatesOpenPage })).toBeNull();
      expect(within(section).queryByTestId('update-state')).toBeNull();
      expect(calls(invoke, 'updates.checkNow')).toHaveLength(0);
      expect(calls(invoke, 'updates.setCheck')).toHaveLength(0);
    });
  }

  it('turning it on checks once and says this is the newest', async () => {
    const { invoke, user } = setup();
    const section = await screen.findByRole('region', { name: en.updatesTitle });
    await user.click(within(section).getByRole('switch', { name: en.updatesCheck }));
    await waitFor(() => expect(within(section).getByTestId('update-state')).toHaveTextContent(en.updatesCurrent));
    expect(calls(invoke, 'updates.setCheck').at(-1)?.[1]).toEqual({ check: true });
    expect(within(section).getByRole('switch', { name: en.updatesCheck })).toBeChecked();
  });

  it('shows a newer version and opens its page through main, sending no address', async () => {
    const { invoke, user } = setup({ latest: '0.2.0' });
    const section = await screen.findByRole('region', { name: en.updatesTitle });
    await user.click(within(section).getByRole('button', { name: en.updatesCheckNow }));
    await waitFor(() => expect(within(section).getByTestId('update-state')).toHaveTextContent(en.updatesAvailable.replace('{version}', '0.2.0')));
    expect(within(section).getByText(en.updatesHowTo)).toBeInTheDocument();
    await user.click(within(section).getByRole('button', { name: en.updatesOpenPage }));
    await waitFor(() => expect(calls(invoke, 'updates.openPage')).toHaveLength(1));
    expect(calls(invoke, 'updates.openPage')[0]?.[1]).toEqual({});
    expect(within(section).queryByRole('alert')).toBeNull();
  });

  it('says when GitHub could not be reached', async () => {
    const { user } = setup({ fails: true });
    const section = await screen.findByRole('region', { name: en.updatesTitle });
    await user.click(within(section).getByRole('button', { name: en.updatesCheckNow }));
    await waitFor(() => expect(within(section).getByTestId('update-state')).toHaveTextContent(en.updatesFailed));
  });

  it('shows nothing when main has no update check', async () => {
    const mock = createMockBridge();
    const bridge: MajarraBridge = { channels: mock.channels.filter((c) => !c.startsWith('updates.')), invoke: mock.invoke };
    const { container } = render(
      <I18nProvider locale="en">
        <UpdatesSection bridge={bridge} />
      </I18nProvider>,
    );
    await waitFor(() => expect(container).toBeEmptyDOMElement());
  });
});

describe('P5-B3 automatic updates in Settings', () => {
  for (const locale of ['en', 'ar'] as const) {
    it(`says what auto mode does, and offers Restart now when a version is ready (${locale})`, async () => {
      const t = WORDS[locale];
      const { invoke, user } = setup({ mode: 'auto', check: true, latest: '0.2.0' }, locale);
      const section = await screen.findByRole('region', { name: t.updatesTitle });
      expect(within(section).getByText(t.updatesIntroAuto)).toBeInTheDocument();
      expect(within(section).getByRole('switch', { name: t.updatesCheckAuto })).toBeChecked();
      await user.click(within(section).getByRole('button', { name: t.updatesCheckNow }));
      await waitFor(() => expect(within(section).getByTestId('update-state')).toHaveTextContent(t.updatesReady.replace('{version}', '0.2.0')));
      await user.click(within(section).getByRole('button', { name: t.updatesRestart }));
      await waitFor(() => expect(calls(invoke, 'updates.restart')).toHaveLength(1));
      expect(calls(invoke, 'updates.restart')[0]?.[1]).toEqual({});
      // Auto mode has no download page to open.
      expect(within(section).queryByRole('button', { name: t.updatesOpenPage })).toBeNull();
    });
  }

  it('shows the download moving, with its per cent in words', async () => {
    const mock = createMockBridge({ updates: { mode: 'auto', check: true } });
    const bridge: MajarraBridge = { channels: mock.channels, invoke: mock.invoke, onUpdatesChanged: mock.onUpdatesChanged };
    render(
      <I18nProvider locale="en">
        <UpdatesSection bridge={bridge} />
      </I18nProvider>,
    );
    const section = await screen.findByRole('region', { name: en.updatesTitle });
    mock.emitUpdatesChanged({ ...STATUS, mode: 'auto', state: 'downloading', latest: '0.2.0', progress: 40 });
    await waitFor(() =>
      expect(within(section).getByTestId('update-state')).toHaveTextContent(en.updatesDownloading.replace('{version}', '0.2.0').replace('{percent}', '40')),
    );
    const bar = within(section).getByRole('progressbar', { name: en.updatesDownloadingLabel });
    expect(bar).toHaveAttribute('aria-valuenow', '40');
    // The fill moves by transform only (STYLE §5).
    expect((bar.firstElementChild as HTMLElement).style.transform).toBe('scaleX(0.4)');
  });

  it('while an update waits, says it installs on quit (only while updates are on) and offers Restart now', async () => {
    const { user } = setup({ mode: 'auto', check: true, ready: true });
    const section = await screen.findByRole('region', { name: en.updatesTitle });
    expect(within(section).getByText(en.updatesOnQuit)).toBeInTheDocument();
    expect(within(section).getByRole('button', { name: en.updatesRestart })).toBeInTheDocument();
    await user.click(within(section).getByRole('switch', { name: en.updatesCheckAuto }));
    await waitFor(() => expect(within(section).queryByText(en.updatesOnQuit)).toBeNull());
  });
});

const STATUS = { check: true, state: 'available', mode: 'notify', current: '0.1.0', latest: '0.2.0', progress: null, notice: false, checkedAt: 5 };

describe('P5-B3 reading the update status', () => {
  const ok = STATUS;
  it('takes exactly the eight fields', () => {
    expect(readUpdateStatus(ok)).toEqual(ok);
    expect(readUpdateStatus({ ...ok, url: 'https://evil.example' })).toBeNull();
    expect(readUpdateStatus({ ...ok, latest: '0.2.0-beta.1' })).toEqual({ ...ok, latest: '0.2.0-beta.1' });
    expect(readUpdateStatus({ ...ok, latest: '0.2.0/../x' })).toBeNull();
    expect(readUpdateStatus({ ...ok, latest: null })).toBeNull();
    expect(readUpdateStatus({ ...ok, state: 'installing' })).toBeNull();
    expect(readUpdateStatus({ ...ok, mode: 'silent' })).toBeNull();
    expect(readUpdateStatus({ ...ok, state: 'downloading', progress: 101 })).toBeNull();
    expect(readUpdateStatus({ ...ok, state: 'downloading', progress: 50 })).toMatchObject({ progress: 50 });
    expect(readUpdateStatus({ ...ok, notice: 'yes' })).toBeNull();
    expect(readUpdateStatus({ ...ok, checkedAt: -1 })).toBeNull();
    expect(readUpdateStatus({ ...ok, current: '0.1.0-dev' })).toEqual({ ...ok, current: '0.1.0-dev' });
  });
});
