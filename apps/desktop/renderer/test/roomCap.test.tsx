/**
 * P2-B7: a room's daily cap in the chat. Refused before the message: the prompt comes back and
 * Suhail says the room (by name) reached today's cap, when it resets and how to raise it. Stopped
 * mid-run: the reply so far stays and Suhail says the same calmly, adding that the other bots of
 * the message won't answer. Same calm note as the bot budget (P2-B5), in the UI language.
 */
import { describe, expect, it, vi } from 'vitest';
import { act, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { readRoom, type MajarraBridge, type ThreadSummary } from '../src/bridge';
import { ChatView } from '../src/chat/ChatView';
import { readRunEvent, sendPrompt } from '../src/chat/api';
import { chatReducer, initialChat, type ChatState, type RunEvent } from '../src/chat/chatState';
import { I18nProvider, type Locale } from '../src/i18n';
import { createMockBridge, SAMPLE_ROOMS, SAMPLE_THREADS, type MockBridge } from '../src/mockBridge';

const TID = '3f1c2a8e-6b1d-4c1e-9f3a-1a2b3c4d5e01';
const ROOM = SAMPLE_ROOMS[0] as (typeof SAMPLE_ROOMS)[number];
const THREAD: ThreadSummary = { ...(SAMPLE_THREADS[0] as ThreadSummary), roomId: ROOM.id };
const CAP = { scope: 'room', scopeId: ROOM.id, capUsd: 0.05, spentUsd: 0.06 } as const;
const STOP = { reason: 'cap', ...CAP } as const;

function bridgeAnswering(answer: unknown) {
  return { channels: [], invoke: vi.fn(async () => answer) } as unknown as MajarraBridge;
}

describe('readRunEvent with a cap stop', () => {
  it('keeps a valid room or routine stop on a cancelled result', () => {
    const event = { type: 'result', runId: 'r', seq: 2, status: 'cancelled', stop: STOP };
    expect(readRunEvent({ threadId: TID, event })).toEqual({ threadId: TID, event });
    const routine = { ...event, stop: { ...STOP, scope: 'routine', scopeId: 'routine-1' } };
    expect(readRunEvent({ threadId: TID, event: routine })).not.toBeNull();
  });

  it.each([
    ['unknown scope', { ...STOP, scope: 'bot' }],
    ['no scope id', { ...STOP, scopeId: '' }],
    ['negative spend', { ...STOP, spentUsd: -1 }],
  ])('drops a result whose stop is off-shape: %s', (_name, stop) => {
    expect(readRunEvent({ threadId: TID, event: { type: 'result', runId: 'r', seq: 0, status: 'cancelled', stop } })).toBeNull();
  });
});

describe('sendPrompt with ROOM_CAP_REACHED', () => {
  it('passes the code and the figures through', async () => {
    const answer = { ok: false, error: { code: 'ROOM_CAP_REACHED', message: 'x', cap: CAP } };
    expect(await sendPrompt(bridgeAnswering(answer), TID, 'مرحبا')).toEqual({ ok: false, code: 'ROOM_CAP_REACHED', cap: CAP });
  });

  it('without valid figures it is a plain failed send', async () => {
    const answer = { ok: false, error: { code: 'ROOM_CAP_REACHED', message: 'x', cap: { ...CAP, capUsd: 'lots' } } };
    expect(await sendPrompt(bridgeAnswering(answer), TID, 'مرحبا')).toEqual({ ok: false, code: 'ROOM_CAP_REACHED' });
  });
});

describe('readRoom and the cap', () => {
  it('reads capDaily, a number or null', () => {
    expect(readRoom({ ...ROOM, capDaily: 2 })?.capDaily).toBe(2);
    expect(readRoom({ ...ROOM, capDaily: null })?.capDaily).toBeNull();
    expect(readRoom({ ...ROOM, capDaily: -1 })).toBeNull();
    expect(readRoom({ ...ROOM, capDaily: '2' })).toBeNull();
  });
});

function sending(): ChatState {
  let s = chatReducer(initialChat(null), { type: 'loaded', messages: [] });
  s = chatReducer(s, { type: 'submit', localId: 'local-1', text: 'مرحبا' });
  return s;
}

describe('chatReducer and the room cap (P2-B7)', () => {
  it('a refused send keeps the figures and the room for the note', () => {
    const s = chatReducer(sending(), { type: 'sendFailed', localId: 'local-1', code: 'ROOM_CAP_REACHED', cap: CAP });
    expect(s.budget).toEqual({ when: 'before', capUsd: 0.05, spentUsd: 0.06, cap: { scope: 'room', scopeId: ROOM.id } });
  });

  it('a run stopped at the cap keeps its text and says why', () => {
    const events: RunEvent[] = [
      { type: 'text_delta', runId: 'r', seq: 0, text: 'نص' },
      { type: 'result', runId: 'r', seq: 1, status: 'cancelled', stop: STOP },
    ];
    const s = events.reduce((acc, event) => chatReducer(acc, { type: 'event', event }), sending());
    expect(s.notice).toBe('cap');
    expect(s.budget).toEqual({ when: 'during', capUsd: 0.05, spentUsd: 0.06, cap: { scope: 'room', scopeId: ROOM.id } });
    expect(s.messages.at(-1)).toMatchObject({ role: 'assistant', text: 'نص' });
  });
});

const COPY: Record<Locale, { before: RegExp; during: RegExp; reset: RegExp; raise: RegExp; others: RegExp; status: RegExp }> = {
  ar: {
    before: /بلغت الغرفة «فريق البداية» حدها اليومي \(\$0\.05\)/,
    during: /أوقفنا الرد هنا لأن الغرفة «فريق البداية» بلغت حدها اليومي/,
    reset: /منتصف الليل/,
    raise: /ارفع الحد اليومي من إعدادات الغرفة/,
    others: /بقية البوتات/,
    status: /توقّف عند الحد اليومي للغرفة/,
  },
  en: {
    before: /The room “فريق البداية” reached today's cap \(\$0\.05\)/,
    during: /I stopped here: the room “فريق البداية” reached today's cap/,
    reset: /resets at midnight/,
    raise: /raise the room's daily cap in its settings/,
    others: /other bots/,
    status: /Stopped at the room's cap for today/,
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

describe.each(['ar', 'en'] as const)('ChatView room cap notes in %s', (locale) => {
  it('refused before the message: the prompt comes back and Suhail names the room, with no alert', async () => {
    const bridge = createMockBridge({
      threads: [THREAD],
      fail: { 'thread.send': { code: 'ROOM_CAP_REACHED', cap: CAP } },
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
    const bridge = createMockBridge({ threads: [THREAD], reply: 'manual' });
    renderIn(locale, bridge);
    await screen.findByRole('textbox');
    await send(userEvent.setup(), 'hello');
    act(() => bridge.emit({ threadId: THREAD.id, event: { runId: 'run-1', type: 'text_delta', seq: 0, text: 'part' } }));
    act(() =>
      bridge.emit({ threadId: THREAD.id, event: { runId: 'run-1', type: 'result', seq: 1, status: 'cancelled', stop: STOP } }),
    );
    const note = await screen.findByText(COPY[locale].during);
    expect(note).toHaveTextContent(COPY[locale].others);
    expect(note).toHaveTextContent(COPY[locale].reset);
    expect(screen.getAllByRole('status').map((el) => el.textContent)).toContainEqual(expect.stringMatching(COPY[locale].status));
    expect(screen.getAllByRole('article').at(-1)).toHaveTextContent('part');
    expect(screen.queryByRole('alert')).toBeNull();
  });
});

describe('mock bridge room cap (P2-B7)', () => {
  it('room.create and room.update take capDaily like main', async () => {
    const bridge = createMockBridge({});
    const created = (await bridge.invoke('room.create', { name: 'Capped', memberIds: [...ROOM.memberIds], capDaily: 2 })) as {
      ok: boolean;
      data: { id: string; capDaily: number | null };
    };
    expect(created).toMatchObject({ ok: true, data: { capDaily: 2 } });
    expect(await bridge.invoke('room.update', { roomId: created.data.id, capDaily: null })).toMatchObject({
      ok: true,
      data: { capDaily: null },
    });
    expect(await bridge.invoke('room.update', { roomId: created.data.id, capDaily: 1001 })).toMatchObject({ ok: false });
    expect(await bridge.invoke('room.create', { name: 'Bad', memberIds: [...ROOM.memberIds], capDaily: -1 })).toMatchObject({
      ok: false,
    });
  });
});
