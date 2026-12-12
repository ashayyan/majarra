import { describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { MajarraBridge } from '../src/bridge';
import { SlackSection } from '../src/connections/SlackSection';
import { getSlack, normalizeOwnerId, pasteSlackToken, readSlackView } from '../src/connections/slackApi';
import { I18nProvider, type Locale } from '../src/i18n';
import { createMockBridge } from '../src/mockBridge';

// P12-I1: bots in Slack.
const VIEW = { enabled: false, ownerId: '', botId: null, appToken: false, botToken: false, state: 'off' as const, failure: null };

function renderSlack(bridge: MajarraBridge, locale: Locale = 'en') {
  render(
    <I18nProvider locale={locale}>
      <main>
        <SlackSection bridge={bridge} />
      </main>
    </I18nProvider>,
  );
}

describe('P12-I1 slack reader', () => {
  it('reads the view field by field and refuses a token or an odd state', () => {
    expect(readSlackView({ ...VIEW, extra: 'x' })).toEqual(VIEW);
    for (const bad of [{ ...VIEW, ownerId: 'someone' }, { ...VIEW, state: 'maybe' }, { ...VIEW, appToken: 'xapp-1' }, null]) {
      expect(readSlackView(bad)).toBeNull();
    }
    expect(normalizeOwnerId(' u012 abc ')).toBe('U012ABC');
  });

  it('asks main to paste a token by kind only, and never throws', async () => {
    const invoke = vi.fn(async () => ({ ok: true, data: VIEW }));
    await pasteSlackToken({ invoke } as unknown as MajarraBridge, 'bot');
    expect(invoke).toHaveBeenLastCalledWith('slack.pasteToken', { kind: 'bot' });
    const broken = { invoke: vi.fn(async () => Promise.reject(new Error('gone'))) } as unknown as MajarraBridge;
    expect(await getSlack(broken)).toEqual({ ok: false, code: 'UNAVAILABLE' });
  });
});

describe('P12-I1 slack section', () => {
  it('pastes both tokens, saves the member ID and turns listening on', async () => {
    const user = userEvent.setup();
    const bridge = createMockBridge({ slack: VIEW, slackClipboard: ['xoxb', 'TEST', 'NOTREAL'].join('-') });
    renderSlack(bridge);
    await screen.findByText('App token: not added');

    // The bot token copied, but the app token asked for: refused, nothing kept.
    await user.click(screen.getByRole('button', { name: 'Paste app token' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('What you copied is not that token');
    await user.click(screen.getByRole('button', { name: 'Paste bot token' }));
    expect(await screen.findByText('Bot token: saved')).toBeInTheDocument();
    expect(screen.queryByText(/NOTREAL/)).toBeNull();

    // Turning on without the app token is refused.
    await user.type(screen.getByRole('textbox', { name: 'Your Slack member ID' }), 'u012abcdef');
    await user.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(bridge.slackView().ownerId).toBe('U012ABCDEF'));
    await user.click(screen.getByRole('checkbox', { name: 'Answer my Slack messages' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Paste both Slack tokens first.');
    expect(bridge.slackView().enabled).toBe(false);
  });

  it('turns on once both tokens and an owner are there, and forget removes the tokens', async () => {
    const user = userEvent.setup();
    const bridge = createMockBridge({ slack: { ...VIEW, ownerId: 'U012ABCDEF', appToken: true, botToken: true } });
    renderSlack(bridge);
    await user.click(await screen.findByRole('checkbox', { name: 'Answer my Slack messages' }));
    expect(await screen.findByText('Listening to your Slack direct messages.')).toBeInTheDocument();
    expect(bridge.slackView().enabled).toBe(true);
    await user.click(screen.getByRole('button', { name: 'Remove Slack tokens' }));
    expect(await screen.findByText('Slack tokens removed. Majarra no longer listens to Slack.')).toBeInTheDocument();
    expect(bridge.slackView()).toMatchObject({ enabled: false, appToken: false, botToken: false });
  });

  it('flags a member ID that is not one', async () => {
    const user = userEvent.setup();
    renderSlack(createMockBridge({ slack: VIEW }));
    await user.type(await screen.findByRole('textbox', { name: 'Your Slack member ID' }), 'ahmed');
    expect(screen.getByRole('alert')).toHaveTextContent('A member ID starts with U or W');
    expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled();
  });

  it('reads in Arabic', async () => {
    renderSlack(createMockBridge({ slack: VIEW }), 'ar');
    expect(await screen.findByRole('button', { name: 'لصق رمز التطبيق' })).toBeInTheDocument();
  });
});
