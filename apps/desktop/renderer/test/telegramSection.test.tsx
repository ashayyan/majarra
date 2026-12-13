import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { MajarraBridge, TelegramView } from '../src/bridge';
import { TelegramSection } from '../src/connections/TelegramSection';
import { getTelegram, pasteTelegramToken, readTelegramView, routeFromValue, routeValue } from '../src/connections/telegramApi';
import { I18nProvider, type Locale } from '../src/i18n';
import { SAMPLE_BOTS, SAMPLE_ROOMS, createMockBridge } from '../src/mockBridge';

// P8-B6: messaging gateway v1, Telegram.
const VIEW: TelegramView = { enabled: false, route: { kind: 'chat' }, token: false, paired: 0, pairing: null, state: 'off', failure: null };
const TOKEN = ['123456789', 'TESTnotARealTokenTESTnotARealToken00'].join(':');

function renderTelegram(bridge: MajarraBridge, locale: Locale = 'en') {
  render(
    <I18nProvider locale={locale}>
      <main>
        <TelegramSection bridge={bridge} />
      </main>
    </I18nProvider>,
  );
}

afterEach(() => {
  vi.useRealTimers();
});

describe('P8-B6 telegram reader', () => {
  it('reads the view field by field and refuses a token, a chat id or an odd state', () => {
    expect(readTelegramView({ ...VIEW, extra: 'x' })).toEqual(VIEW);
    const room = { ...VIEW, route: { kind: 'room', roomId: 'r1' }, pairing: { code: 'K7QM4XPA', expiresAt: '2026-12-12T09:10:00.000Z' } };
    expect(readTelegramView(room)).toEqual(room);
    for (const bad of [
      { ...VIEW, state: 'maybe' },
      { ...VIEW, token: TOKEN },
      { ...VIEW, route: { kind: 'room' } },
      { ...VIEW, paired: -1 },
      { ...VIEW, pairing: { code: 'nope', expiresAt: 'x' } },
      null,
    ]) {
      expect(readTelegramView(bad)).toBeNull();
    }
  });

  it('turns a route into a select value and back', () => {
    for (const r of [{ kind: 'chat' }, { kind: 'bot', botId: 'b1' }, { kind: 'room', roomId: 'r1' }] as const) {
      expect(routeFromValue(routeValue(r))).toEqual(r);
    }
    expect(routeFromValue('elsewhere:1')).toBeNull();
  });

  it('asks main to paste with nothing in the payload, and never throws', async () => {
    const invoke = vi.fn(async () => ({ ok: true, data: VIEW }));
    await pasteTelegramToken({ invoke } as unknown as MajarraBridge);
    expect(invoke).toHaveBeenLastCalledWith('telegram.pasteToken', {});
    const broken = { invoke: vi.fn(async () => Promise.reject(new Error('gone'))) } as unknown as MajarraBridge;
    expect(await getTelegram(broken)).toEqual({ ok: false, code: 'UNAVAILABLE' });
  });
});

describe('P8-B6 telegram section', () => {
  it('pastes the token, picks a room, turns on and shows a pairing code', async () => {
    const user = userEvent.setup();
    const bridge = createMockBridge({ telegram: VIEW, telegramClipboard: 'hello' });
    renderTelegram(bridge);
    await screen.findByText('Bot token: not added');

    // Something else copied: refused, nothing kept.
    await user.click(screen.getByRole('button', { name: 'Paste bot token' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('What you copied is not a bot token');

    // Turning on without the token is refused.
    await user.click(screen.getByRole('checkbox', { name: 'Answer my Telegram messages' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Paste the bot token first.');

    bridge.setTelegramClipboard(TOKEN);
    await user.click(screen.getByRole('button', { name: 'Paste bot token' }));
    expect(await screen.findByText('Bot token: saved')).toBeInTheDocument();
    expect(screen.queryByText(/TESTnotAReal/)).toBeNull();

    const room = SAMPLE_ROOMS[0];
    if (!room) throw new Error('no sample room');
    await user.selectOptions(screen.getByRole('combobox', { name: 'Who answers' }), screen.getByRole('option', { name: room.name }));
    await waitFor(() => expect(bridge.telegramView().route).toEqual({ kind: 'room', roomId: room.id }));

    expect(screen.getByRole('button', { name: 'Pair my Telegram' })).toBeDisabled();
    await user.click(screen.getByRole('checkbox', { name: 'Answer my Telegram messages' }));
    expect(await screen.findByText('Listening to your Telegram bot.')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Pair my Telegram' }));
    const code = bridge.telegramView().pairing?.code ?? '';
    expect(code).toMatch(/^[A-HJ-NP-Z2-9]{8}$/);
    expect(await screen.findByText(code)).toBeInTheDocument();
  });

  it('sees the chat get paired while the code shows, and unpairs on ask', async () => {
    const user = userEvent.setup();
    const bridge = createMockBridge({ telegram: { ...VIEW, token: true, enabled: true, state: 'on' } });
    renderTelegram(bridge);
    await user.click(await screen.findByRole('button', { name: 'Pair my Telegram' }));
    await screen.findByText(bridge.telegramView().pairing?.code ?? '?');
    act(() => bridge.telegramPairChat());
    expect(await screen.findByText('Paired chats: 1', undefined, { timeout: 5000 })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Unpair all chats' }));
    expect(await screen.findByText('Paired chats: none')).toBeInTheDocument();
    expect(bridge.telegramView().paired).toBe(0);
  });

  it('forget removes the token and every pairing', async () => {
    const user = userEvent.setup();
    const bot = SAMPLE_BOTS[0];
    if (!bot) throw new Error('no sample bot');
    const bridge = createMockBridge({ telegram: { ...VIEW, token: true, enabled: true, paired: 2, route: { kind: 'bot', botId: bot.id }, state: 'on' } });
    renderTelegram(bridge);
    expect(await screen.findByRole('combobox', { name: 'Who answers' })).toHaveValue(`bot:${bot.id}`);
    await user.click(screen.getByRole('button', { name: 'Remove Telegram bot' }));
    expect(await screen.findByText('Telegram bot removed. Majarra no longer reads Telegram.')).toBeInTheDocument();
    expect(bridge.telegramView()).toMatchObject({ enabled: false, token: false, paired: 0 });
  });

  it('reads in Arabic', async () => {
    renderTelegram(createMockBridge({ telegram: VIEW }), 'ar');
    expect(await screen.findByRole('button', { name: 'لصق رمز البوت' })).toBeInTheDocument();
  });
});
