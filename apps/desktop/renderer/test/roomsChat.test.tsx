import { describe, expect, it } from 'vitest';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ChatView, type RoomChat } from '../src/chat/ChatView';
import { I18nProvider, type Locale } from '../src/i18n';
import type { ThreadSummary } from '../src/bridge';
import { createMockBridge, SAMPLE_BOTS, SAMPLE_ROOMS, type MockBridge, type MockBridgeOptions } from '../src/mockBridge';

/** P2-F2: a room thread: who spoke, whose turn, @mention autocomplete, room notices. */

const [GENERAL, RESEARCHER, OPERATOR] = SAMPLE_BOTS as unknown as [
  (typeof SAMPLE_BOTS)[number],
  (typeof SAMPLE_BOTS)[number],
  (typeof SAMPLE_BOTS)[number],
];
const ROOM_DATA = SAMPLE_ROOMS[0] as (typeof SAMPLE_ROOMS)[number];
const speakers = SAMPLE_BOTS.map((b) => ({ id: b.id, name: b.name, avatar: b.avatar }));
const ROOM: RoomChat = { id: ROOM_DATA.id, name: ROOM_DATA.name, members: speakers, leadId: GENERAL.id };
const THREAD: ThreadSummary = {
  id: '3f1c2a8e-6b1d-4c1e-9f3a-1a2b3c4d5e99',
  title: 'Team plan',
  createdAt: '2026-12-10T07:00:00.000Z',
  updatedAt: '2026-12-10T07:00:00.000Z',
  roomId: ROOM_DATA.id,
};

function renderRoom(opts: { locale?: Locale; threadId?: string | null; mock?: MockBridgeOptions; room?: RoomChat } = {}) {
  const bridge: MockBridge = createMockBridge({ threads: [THREAD], stepMs: 5, ...opts.mock });
  render(
    <I18nProvider locale={opts.locale ?? 'en'}>
      <ChatView
        bridge={bridge}
        threadId={opts.threadId === undefined ? THREAD.id : opts.threadId}
        room={opts.room ?? ROOM}
        speakers={speakers}
      />
    </I18nProvider>,
  );
  return { bridge, user: userEvent.setup() };
}

const box = (locale: Locale = 'en') => screen.getByRole('combobox', { name: locale === 'en' ? 'Your message' : 'رسالتك' });

describe('@mention autocomplete (combobox + listbox)', () => {
  it('opens on @ with every member, filters as you type (English), arrows wrap, Tab inserts', async () => {
    const { user } = renderRoom();
    await screen.findByText(/A message with no @name goes to/);
    const input = box();
    expect(input).toHaveAttribute('aria-expanded', 'false');
    await user.click(input);
    await user.keyboard('Hi @');
    expect(input).toHaveAttribute('aria-expanded', 'true');
    const list = screen.getByRole('listbox', { name: 'Room members' });
    expect(within(list).getAllByRole('option').map((o) => o.textContent)).toEqual([
      'Generallead',
      'الباحث',
      'Computer operator',
    ]);
    const options = () => within(list).getAllByRole('option');
    expect(input).toHaveAttribute('aria-activedescendant', options()[0]?.id);
    await user.keyboard('{ArrowUp}');
    expect(input).toHaveAttribute('aria-activedescendant', options()[2]?.id);
    expect(options()[2]).toHaveAttribute('aria-selected', 'true');
    await user.keyboard('{ArrowDown}');
    expect(input).toHaveAttribute('aria-activedescendant', options()[0]?.id);

    await user.keyboard('CoM');
    expect(options().map((o) => o.textContent)).toEqual(['Computer operator']);
    await user.keyboard('{Tab}');
    expect(input).toHaveValue('Hi @Computer operator ');
    expect(input).toHaveAttribute('aria-expanded', 'false');
    expect(input).toHaveFocus();
  });

  it('filters Arabic names in the Arabic UI and Enter inserts without sending', async () => {
    const { user, bridge } = renderRoom({ locale: 'ar' });
    await screen.findByText(/الرسالة الخالية من @اسم تذهب/);
    const input = box('ar');
    await user.click(input);
    await user.keyboard('@الب');
    const list = screen.getByRole('listbox', { name: 'أعضاء الغرفة' });
    expect(within(list).getAllByRole('option').map((o) => o.textContent)).toEqual(['الباحث']);
    expect(screen.getByText('المطابقون: 1. الأسهم للاختيار، وEnter للإدراج.')).toBeInTheDocument();
    await user.keyboard('{Enter}');
    expect(input).toHaveValue('@الباحث ');
    expect(bridge.sent).toEqual([]);
  });

  it('Escape closes until the next @, says when nothing matches, and Enter then sends', async () => {
    const { user, bridge } = renderRoom();
    await screen.findByText(/A message with no @name goes to/);
    const input = box();
    await user.click(input);
    await user.keyboard('@zz');
    expect(document.querySelector('.mention-none')).toHaveTextContent('No member by that name.');
    await user.keyboard('{Escape}');
    expect(input).toHaveAttribute('aria-expanded', 'false');
    await user.keyboard('z');
    expect(input).toHaveAttribute('aria-expanded', 'false');
    await user.keyboard(' @');
    expect(input).toHaveAttribute('aria-expanded', 'true');
    await user.keyboard('{Escape}{Enter}');
    await waitFor(() => expect(bridge.sent.map((s) => s.text)).toEqual(['@zzz @']));
  });

  it('leaves keys to an IME while it composes', async () => {
    const { user } = renderRoom();
    await screen.findByText(/A message with no @name goes to/);
    const input = box();
    await user.click(input);
    await user.keyboard('@G');
    fireEvent.keyDown(input, { key: 'Enter', isComposing: true });
    fireEvent.keyDown(input, { key: 'Tab', keyCode: 229 });
    expect(input).toHaveValue('@G');
    expect(input).toHaveAttribute('aria-expanded', 'true');
  });

  it('a plain thread has no combobox', async () => {
    const bridge = createMockBridge({ threads: [] });
    render(<ChatView bridge={bridge} threadId={null} />);
    expect(screen.getByRole('textbox', { name: 'رسالتك' })).not.toHaveAttribute('role', 'combobox');
    expect(screen.queryByRole('listbox')).toBeNull();
  });
});

describe('who spoke and whose turn', () => {
  it('labels stored replies with their bot (planet and name, dir=auto)', async () => {
    renderRoom({
      mock: {
        messages: {
          [THREAD.id]: [
            { role: 'user', text: '@الباحث and @General' },
            { role: 'assistant', text: 'found it', botId: RESEARCHER.id },
            { role: 'assistant', text: 'planned', botId: GENERAL.id },
            { role: 'assistant', text: 'old', botId: 'gone-bot' },
          ],
        },
      },
    });
    const log = await screen.findByRole('list', { name: 'Messages' });
    const tags = log.querySelectorAll('.speaker');
    expect([...tags].map((t) => t.textContent)).toEqual(['الباحث', 'General', 'A deleted bot']);
    expect(tags[0]?.querySelector('.speaker-name')).toHaveAttribute('dir', 'auto');
    expect(tags[0]?.querySelector('.speaker-planet')).toHaveAttribute('data-planet', 'oasis');
  });

  it('routes like main: mentioned members answer in turn, each reply attributed; the run line says who is next', async () => {
    const { user, bridge } = renderRoom({ threadId: null, mock: { stepMs: 30 } });
    expect(screen.getByRole('heading', { level: 2 })).toHaveTextContent(`New chat in ${ROOM.name}`);
    await user.click(box());
    await user.keyboard('@Computer operator then @الباحث please');
    await user.keyboard('{Escape}{Enter}');
    await waitFor(() =>
      expect(document.querySelector('.run-line-text')).toHaveTextContent('Computer operator is answering… Next: الباحث.'),
    );
    await waitFor(() => expect(document.querySelector('.run-line-text')).toHaveTextContent('الباحث is answering…'), {
      timeout: 3000,
    });
    await waitFor(() => expect(document.querySelector('.run-line-text')).toHaveTextContent('Reply received.'), {
      timeout: 3000,
    });
    const tags = [...document.querySelectorAll('.chat-log .speaker')].map((t) => t.textContent);
    expect(tags).toEqual(['Computer operator', 'الباحث']);
    expect(bridge.sent).toHaveLength(1);
    expect(OPERATOR.name).toBe('Computer operator');
  });

  it('an untagged message goes to the lead', async () => {
    const { user } = renderRoom({ threadId: null });
    await user.click(box());
    await user.keyboard('hello team{Enter}');
    await waitFor(() => expect([...document.querySelectorAll('.chat-log .speaker')].map((t) => t.textContent)).toEqual(['General']), {
      timeout: 3000,
    });
  });

  it('the header draws the constellation and says members and lead in words', async () => {
    renderRoom();
    await screen.findByText('Members: General, الباحث, and Computer operator. General leads.');
    expect(document.querySelectorAll('.chat-room .room-sky-star')).toHaveLength(3);
    expect(document.querySelector('.chat-room .room-sky-star[data-lead] .room-sky-crown svg')).not.toBeNull();
  });
});

describe('room notices', () => {
  it('ROOM_EMPTY: a calm note and the prompt back in the box', async () => {
    const { user } = renderRoom({ mock: { fail: { 'thread.send': 'ROOM_EMPTY' } } });
    await screen.findByText(/A message with no @name goes to/);
    await user.click(box());
    await user.keyboard('anyone?{Enter}');
    expect(await screen.findByText(/This room has no bots left/)).toBeInTheDocument();
    expect(screen.queryByRole('alert')).toBeNull();
    expect(box()).toHaveValue('anyone?');
  });

  it('a member at its budget is named, in Arabic', async () => {
    const { user } = renderRoom({
      locale: 'ar',
      mock: { fail: { 'thread.send': { code: 'BOT_BUDGET_REACHED', budget: { botId: RESEARCHER.id, capUsd: 1, spentUsd: 1.2 } } } },
    });
    await screen.findByText(/الرسالة الخالية من @اسم تذهب/);
    await user.click(box('ar'));
    await user.keyboard('مرحبا{Enter}');
    expect(await screen.findByText(/بلغ «الباحث» حده اليومي \(\$1\.00\)، فلم نرسل رسالتك إلى أحد في الغرفة/)).toBeInTheDocument();
  });

  it('a mid-run budget stop ends that member only; the next still answers', async () => {
    const { user, bridge } = renderRoom({ mock: { reply: 'manual' } });
    await screen.findByText(/A message with no @name goes to/);
    await user.click(box());
    await user.keyboard('@الباحث @General go');
    await user.keyboard('{Escape}{Enter}');
    await waitFor(() => expect(bridge.sent).toHaveLength(1));
    const stop = { reason: 'budget', botId: RESEARCHER.id, capUsd: 2, spentUsd: 2 };
    act(() => {
      bridge.emit({ threadId: THREAD.id, botId: RESEARCHER.id, event: { type: 'text_delta', text: 'part', runId: 'a', seq: 0 } });
      bridge.emit({ threadId: THREAD.id, botId: RESEARCHER.id, event: { type: 'result', status: 'cancelled', stop, runId: 'a', seq: 1 } });
    });
    expect(await screen.findByText(/I stopped الباحث here: it reached today's budget \(\$2\.00\)/)).toBeInTheDocument();
    await waitFor(() => expect(document.querySelector('.run-line-text')).toHaveTextContent('General is answering…'));
  });
});

describe('P12-H3 the chat owner', () => {
  it('starts as the lead; handing it on is said, crowned, and untagged messages go there', async () => {
    const { bridge, user } = renderRoom();
    const pick = await screen.findByRole('combobox', { name: 'Owns this chat' });
    expect(pick).toHaveValue(GENERAL.id);
    await user.selectOptions(pick, RESEARCHER.id);
    expect(await screen.findByText(`Handed from General to ${RESEARCHER.name}.`)).toBeInTheDocument();
    expect(pick).toHaveValue(RESEARCHER.id);
    await screen.findByText(`Members: General, الباحث, and Computer operator. ${RESEARCHER.name} leads.`);
    await act(async () => {
      expect(await bridge.invoke('room.owner', { threadId: THREAD.id })).toMatchObject({
        ok: true,
        data: { ownerBotId: RESEARCHER.id, log: [{ fromBotId: GENERAL.id, toBotId: RESEARCHER.id }] },
      });
    });
    await user.click(box());
    await user.keyboard('who takes this?{Enter}');
    await waitFor(() => expect([...document.querySelectorAll('.chat-log .speaker')].map((t) => t.textContent)).toContain(RESEARCHER.name), {
      timeout: 3000,
    });
  });

  it('shows in Arabic and says when a change fails', async () => {
    const { user } = renderRoom({ locale: 'ar', mock: { fail: { 'room.setOwner': 'INTERNAL' } } });
    const pick = await screen.findByRole('combobox', { name: 'مسؤول هذه المحادثة' });
    await user.selectOptions(pick, OPERATOR.id);
    expect(await screen.findByRole('alert')).toHaveTextContent('تعذّر تغيير المسؤول. حاول مرة أخرى.');
    expect(pick).toHaveValue(GENERAL.id);
  });

  it('a new room chat has no owner pick until it exists', async () => {
    renderRoom({ threadId: null });
    await screen.findByText(/A message with no @name goes to/);
    expect(screen.queryByRole('combobox', { name: 'Owns this chat' })).toBeNull();
  });
});
