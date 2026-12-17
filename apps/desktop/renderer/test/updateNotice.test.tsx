import { describe, expect, it, vi } from 'vitest';
import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { BridgeChannel, MajarraBridge } from '../src/bridge';
import { I18nProvider, type Locale } from '../src/i18n';
import { UpdateNotice } from '../src/settings/UpdateNotice';
import { createMockBridge, type MockBridgeOptions } from '../src/mockBridge';
import ar from '../src/i18n/ar.json';
import en from '../src/i18n/en.json';

/** P5-B3, automatic updates: the calm "Update ready, restart to finish" notice in the window's corner. */
const WORDS = { ar, en } as const;

const READY = {
  check: true,
  state: 'ready',
  mode: 'auto',
  current: '0.1.0',
  latest: '0.2.0',
  progress: null,
  notice: true,
  checkedAt: 1,
} as const;

function setup(updates: MockBridgeOptions['updates'] = { mode: 'auto', check: true }, locale: Locale = 'en') {
  const mock = createMockBridge({ updates });
  const invoke = vi.fn((channel: BridgeChannel, payload: unknown) => mock.invoke(channel, payload as never));
  const bridge: MajarraBridge = { channels: mock.channels, invoke: invoke as MajarraBridge['invoke'], onUpdatesChanged: mock.onUpdatesChanged };
  const view = render(
    <I18nProvider locale={locale}>
      <UpdateNotice bridge={bridge} />
    </I18nProvider>,
  );
  return { mock, invoke, view, user: userEvent.setup() };
}

const calls = (invoke: ReturnType<typeof vi.fn>, channel: string) => invoke.mock.calls.filter(([c]) => c === channel);

describe('UpdateNotice', () => {
  it('shows nothing while no update waits', async () => {
    const { invoke, view } = setup();
    await waitFor(() => expect(calls(invoke, 'updates.status')).toHaveLength(1));
    expect(view.container).toBeEmptyDOMElement();
  });

  for (const locale of ['en', 'ar'] as const) {
    it(`says an update is ready when main pushes one, with Restart now and Later (${locale})`, async () => {
      const t = WORDS[locale];
      const { mock, invoke, user } = setup(undefined, locale);
      await waitFor(() => expect(calls(invoke, 'updates.status')).toHaveLength(1));
      act(() => mock.emitUpdatesChanged(READY));
      const notice = await screen.findByRole('region', { name: t.updatesNoticeTitle });
      expect(within(notice).getByText(t.updatesNoticeBody.replace('{version}', '0.2.0'))).toBeInTheDocument();
      const restart = within(notice).getByRole('button', { name: t.updatesRestart });
      expect(restart).toHaveClass('btn-primary');
      expect(within(notice).getByRole('button', { name: t.updatesLater })).not.toHaveClass('btn-primary');
      await user.click(restart);
      await waitFor(() => expect(calls(invoke, 'updates.restart')).toHaveLength(1));
    });
  }

  it('shows an update already waiting when the window opens', async () => {
    setup({ mode: 'auto', check: true, ready: true });
    expect(await screen.findByRole('region', { name: en.updatesNoticeTitle })).toBeInTheDocument();
  });

  it('Later hides it and tells main, which installs on quit', async () => {
    const { invoke, user } = setup({ mode: 'auto', check: true, ready: true });
    const notice = await screen.findByRole('region', { name: en.updatesNoticeTitle });
    await user.click(within(notice).getByRole('button', { name: en.updatesLater }));
    await waitFor(() => expect(screen.queryByRole('region', { name: en.updatesNoticeTitle })).toBeNull());
    expect(calls(invoke, 'updates.later')).toHaveLength(1);
    expect(calls(invoke, 'updates.later')[0]?.[1]).toEqual({});
  });

  it('says so when the restart did not happen, and keeps the notice', async () => {
    const { mock, invoke, user } = setup();
    await waitFor(() => expect(calls(invoke, 'updates.status')).toHaveLength(1));
    // Main says ready, but its own state is not: Restart now answers restarting: false.
    act(() => mock.emitUpdatesChanged(READY));
    const notice = await screen.findByRole('region', { name: en.updatesNoticeTitle });
    await user.click(within(notice).getByRole('button', { name: en.updatesRestart }));
    expect(await within(notice).findByRole('alert')).toHaveTextContent(en.updatesRestartFailed);
  });

  it('ignores a push that is not a status', async () => {
    const { mock, invoke, view } = setup();
    await waitFor(() => expect(calls(invoke, 'updates.status')).toHaveLength(1));
    act(() => mock.emitUpdatesChanged({ ...READY, latest: 'https://evil.example' }));
    act(() => mock.emitUpdatesChanged('ready'));
    expect(view.container).toBeEmptyDOMElement();
  });

  it('lives: Suhail twinkles and the gold edge breathes, both through motion.css', async () => {
    setup({ mode: 'auto', check: true, ready: true });
    const notice = await screen.findByRole('region', { name: en.updatesNoticeTitle });
    expect(notice.querySelector('.update-notice-edge')).not.toBeNull();
    expect(notice.querySelector('.sprite-suhail')).not.toBeNull();
  });
});
