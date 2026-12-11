/**
 * P2-B5 (AC16): a bot's daily budget in the chat. Refused before a run: the prompt comes back
 * and Suhail says the bot reached today's budget, when it resets and how to raise it. Stopped
 * mid-run: the reply so far stays and Suhail says the same calmly. Never an error stack, and
 * always in the UI language.
 */
import { describe, expect, it, vi } from 'vitest';
import { act, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { MajarraBridge, ThreadSummary } from '../src/bridge';
import { ChatView } from '../src/chat/ChatView';
import { readRunEvent, sendPrompt } from '../src/chat/api';
import { chatReducer, initialChat, type ChatState, type RunEvent } from '../src/chat/chatState';
import { I18nProvider, type Locale } from '../src/i18n';
import { createMockBridge, SAMPLE_THREADS, type MockBridge } from '../src/mockBridge';

const TID = '3f1c2a8e-6b1d-4c1e-9f3a-1a2b3c4d5e01';
const THREAD = SAMPLE_THREADS[0] as ThreadSummary;
const BUDGET = { botId: 'bot-1', capUsd: 0.05, spentUsd: 0.06 };
const STOP = { reason: 'budget', ...BUDGET };

function bridgeAnswering(answer: unknown) {
  return { channels: [], invoke: vi.fn(async () => answer) } as unknown as MajarraBridge;
}

describe('readRunEvent with a budget stop', () => {
  it('keeps a valid stop on a cancelled result', () => {
    const event = { type: 'result', runId: 'r', seq: 2, status: 'cancelled', stop: STOP };
    expect(readRunEvent({ threadId: TID, event })).toEqual({ threadId: TID, event });
  });

  it.each([
    ['unknown reason', { ...STOP, reason: 'other' }],
    ['negative cap', { ...STOP, capUsd: -1 }],
    ['cap that is not a number', { ...STOP, capUsd: '0.05' }],
  ])('drops a result whose stop is off-shape: %s', (_name, stop) => {
    expect(readRunEvent({ threadId: TID, event: { type: 'result', runId: 'r', seq: 0, status: 'cancelled', stop } })).toBeNull();
  });
});

describe('sendPrompt with BOT_BUDGET_REACHED', () => {
  it('passes the code and the figures through', async () => {
    const answer = { ok: false, error: { code: 'BOT_BUDGET_REACHED', message: 'x', budget: BUDGET } };
    expect(await sendPrompt(bridgeAnswering(answer), TID, 'مرحبا')).toEqual({
      ok: false,
      code: 'BOT_BUDGET_REACHED',
      // P2-F2: the bot is named, so a room can say which member is at its cap.
      budget: { capUsd: 0.05, spentUsd: 0.06, botId: 'bot-1' },
    });
  });

  it('without valid figures it is a plain failed send', async () => {
    const answer = { ok: false, error: { code: 'BOT_BUDGET_REACHED', message: 'x', budget: { capUsd: 'lots' } } };
    expect(await sendPrompt(bridgeAnswering(answer), TID, 'مرحبا')).toEqual({ ok: false, code: 'BOT_BUDGET_REACHED' });
  });
});

function sending(): ChatState {
  let s = chatReducer(initialChat(null), { type: 'loaded', messages: [] });
  s = chatReducer(s, { type: 'submit', localId: 'local-1', text: 'مرحبا' });
  return s;
}

describe('chatReducer and the budget (P2-B5)', () => {
  it('a refused send keeps the figures for the note, and the next prompt clears them', () => {
    let s = chatReducer(sending(), {
      type: 'sendFailed',
      localId: 'local-1',
      code: 'BOT_BUDGET_REACHED',
      budget: { capUsd: 0.05, spentUsd: 0.06 },
    });
    expect(s.budget).toEqual({ when: 'before', capUsd: 0.05, spentUsd: 0.06 });
    expect(s.messages).toEqual([]);
    s = chatReducer(s, { type: 'submit', localId: 'local-2', text: 'ثانية' });
    expect(s.budget).toBeNull();
  });

  it('a run stopped at the budget keeps its text and says why', () => {
    const events: RunEvent[] = [
      { type: 'text_delta', runId: 'r', seq: 0, text: 'نص' },
      { type: 'result', runId: 'r', seq: 1, status: 'cancelled', stop: { ...STOP, reason: 'budget' } },
    ];
    const s = events.reduce((acc, event) => chatReducer(acc, { type: 'event', event }), sending());
    expect(s.notice).toBe('budget');
    expect(s.budget).toEqual({ when: 'during', capUsd: 0.05, spentUsd: 0.06, botId: 'bot-1' });
    expect(s.messages.at(-1)).toMatchObject({ role: 'assistant', text: 'نص' });
    expect(s.runError).toBeNull();
  });
});

const COPY: Record<Locale, { before: RegExp; during: RegExp; reset: RegExp; raise: RegExp; status: RegExp }> = {
  ar: {
    before: /بلغ البوت حده اليومي \(\$0\.05\)/,
    during: /أوقفنا البوت هنا/,
    reset: /منتصف الليل/,
    raise: /ارفع حده اليومي من إعدادات البوت/,
    status: /توقّف عند الحد اليومي/,
  },
  en: {
    before: /This bot reached today's budget \(\$0\.05\)/,
    during: /I stopped the bot here/,
    reset: /resets at midnight/,
    raise: /raise its daily budget in the bot's settings/,
    status: /Stopped at today's budget/,
  },
};

function renderIn(locale: Locale, bridge: MockBridge) {
  render(
    <I18nProvider locale={locale}>
      <ChatView bridge={bridge} threadId={THREAD.id} />
    </I18nProvider>,
  );
}

async function send(user: ReturnType<typeof userEvent.setup>, text: string) {
  const box = screen.getByRole('textbox');
  await user.click(box);
  await user.keyboard(`${text}{Enter}`);
  return box;
}

describe.each(['ar', 'en'] as const)('ChatView budget notes in %s', (locale) => {
  it('refused before the run: the prompt comes back and Suhail explains, with no alert', async () => {
    const bridge = createMockBridge({
      threads: SAMPLE_THREADS,
      fail: { 'thread.send': { code: 'BOT_BUDGET_REACHED', budget: BUDGET } },
      reply: 'manual',
    });
    renderIn(locale, bridge);
    await screen.findByRole('textbox');
    const box = await send(userEvent.setup(), 'hello');
    const note = await screen.findByText(COPY[locale].before);
    expect(note).toHaveTextContent(COPY[locale].reset);
    expect(note).toHaveTextContent(COPY[locale].raise);
    expect(box).toHaveValue('hello');
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('stopped mid-run: the reply so far stays and Suhail explains calmly', async () => {
    const bridge = createMockBridge({ threads: SAMPLE_THREADS, reply: 'manual' });
    renderIn(locale, bridge);
    await screen.findByRole('textbox');
    await send(userEvent.setup(), 'hello');
    act(() => bridge.emit({ threadId: THREAD.id, event: { runId: 'run-1', type: 'text_delta', seq: 0, text: 'part' } }));
    act(() =>
      bridge.emit({ threadId: THREAD.id, event: { runId: 'run-1', type: 'result', seq: 1, status: 'cancelled', stop: STOP } }),
    );
    const note = await screen.findByText(COPY[locale].during);
    expect(note).toHaveTextContent(COPY[locale].reset);
    expect(note).toHaveTextContent(COPY[locale].raise);
    expect(screen.getAllByRole('status').map((el) => el.textContent)).toContainEqual(expect.stringMatching(COPY[locale].status));
    expect(screen.getAllByRole('article').at(-1)).toHaveTextContent('part');
    expect(screen.queryByRole('alert')).toBeNull();
  });
});
