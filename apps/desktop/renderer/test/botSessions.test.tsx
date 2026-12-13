import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { BotSessionSiteView, BridgeChannel, MajarraBridge } from '../src/bridge';
import { I18nProvider, type Locale } from '../src/i18n';
import { BotSessionsSection } from '../src/settings/BotSessionsSection';
import { SettingsScreen } from '../src/settings/SettingsScreen';
import { listBotSessions, readBotSessions, signOutBotSite } from '../src/settings/botSessions';
import { createMockBridge } from '../src/mockBridge';
import ar from '../src/i18n/ar.json';
import en from '../src/i18n/en.json';

// P12-M1: the sites the bots' browser stays signed in to, and signing it out.
const SITES: BotSessionSiteView[] = [
  { site: 'github.com', cookies: 4 },
  { site: 'noon.com', cookies: 2 },
  { site: 'amazon.co.uk', cookies: 1 },
];

function setup(locale: Locale = 'en', botSessions: BotSessionSiteView[] = SITES) {
  const mock = createMockBridge({ botSessions });
  const invoke = vi.fn((channel: BridgeChannel, payload: unknown) => mock.invoke(channel, payload as never));
  const bridge: MajarraBridge = { channels: mock.channels, invoke: invoke as MajarraBridge['invoke'] };
  render(
    <I18nProvider locale={locale}>
      <BotSessionsSection bridge={bridge} />
    </I18nProvider>,
  );
  return { invoke, user: userEvent.setup() };
}

const calls = (invoke: ReturnType<typeof vi.fn>, channel: string) => invoke.mock.calls.filter(([c]) => c === channel).map(([, p]) => p);

describe('P12-M1 bot sessions reader', () => {
  it('keeps only plain site names with a count, and never throws', async () => {
    expect(
      readBotSessions({
        sites: [
          { site: 'github.com', cookies: 2 },
          { site: 'https://x.com', cookies: 1 },
          { site: 'noon.com', cookies: 0 },
          { site: 'a.com', cookies: 1, value: 'secret' },
        ],
      }),
    ).toEqual([
      { site: 'github.com', cookies: 2 },
      { site: 'a.com', cookies: 1 },
    ]);
    expect(readBotSessions({ nope: [] })).toBeNull();
    const broken = { channels: ['botSessions.list'], invoke: vi.fn(async () => Promise.reject(new Error('gone'))) } as unknown as MajarraBridge;
    expect(await listBotSessions(broken)).toEqual({ ok: false, code: 'UNAVAILABLE' });
    expect(await listBotSessions({ channels: [], invoke: vi.fn() } as unknown as MajarraBridge)).toEqual({ ok: false, code: 'NOT_IMPLEMENTED' });
    expect(await signOutBotSite(broken, 'https://evil.example/')).toEqual({ ok: false, code: 'INVALID_PAYLOAD' });
  });
});

describe('P12-M1 sites the bots are signed in to', () => {
  for (const locale of ['en', 'ar'] as const) {
    it(`lists the sites and signs out of one at once (${locale})`, async () => {
      const t = locale === 'en' ? en : ar;
      const { invoke, user } = setup(locale);
      const list = await screen.findByRole('list', { name: t.botSessListLabel });
      expect(within(list).getAllByRole('listitem').map((li) => li.textContent)).toEqual(
        SITES.map((s) => `${s.site}${t.botSessSignOut}`),
      );
      await user.click(within(list).getByRole('button', { name: t.botSessSignOutOf.replace('{site}', 'noon.com') }));
      expect(calls(invoke, 'botSessions.signOut')).toEqual([{ site: 'noon.com' }]);
      await waitFor(() => expect(within(list).queryByText('noon.com')).toBeNull());
      expect(screen.getByText(t.botSessDone.replace('{site}', 'noon.com'))).toBeInTheDocument();
    });
  }

  it('signs out of every site only after a second press', async () => {
    const { invoke, user } = setup();
    await user.click(await screen.findByRole('button', { name: en.botSessSignOutAll }));
    expect(calls(invoke, 'botSessions.signOutAll')).toEqual([]);
    expect(screen.getByText(en.botSessConfirmAll.replace('{count}', '3'))).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: en.botSessKeep }));
    expect(calls(invoke, 'botSessions.signOutAll')).toEqual([]);
    await user.click(screen.getByRole('button', { name: en.botSessSignOutAll }));
    await user.click(screen.getByRole('button', { name: en.botSessConfirmYes }));
    expect(calls(invoke, 'botSessions.signOutAll')).toEqual([{}]);
    expect(await screen.findByText(en.botSessEmpty)).toBeInTheDocument();
    expect(screen.getByText(en.botSessDoneAll)).toBeInTheDocument();
  });

  it('says so when the bots are signed in nowhere', async () => {
    setup('en', []);
    expect(await screen.findByText(en.botSessEmpty)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: en.botSessSignOutAll })).toBeNull();
  });

  it('shows in the settings screen', async () => {
    const mock = createMockBridge({ botSessions: SITES });
    render(
      <I18nProvider locale="en">
        <SettingsScreen bridge={mock} onClose={vi.fn()} />
      </I18nProvider>,
    );
    fireEvent.click(screen.getByRole('tab', { name: en.settingsGroupBots }));
    expect(await screen.findByRole('region', { name: en.botSessTitle })).toBeInTheDocument();
  });
});
