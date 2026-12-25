import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { App } from '../src/App';
import type { ThreadSummary } from '../src/bridge';
import { ArchivedChats } from '../src/settings/ArchivedChats';
import { createMockBridge, SAMPLE_BOTS, SAMPLE_THREADS, type MockBridgeOptions } from '../src/mockBridge';
import { fillTemplate } from '../src/galaxy/model';
import { pinsFirst } from '../src/ThreadList';
import en from '../src/i18n/en.json';

vi.mock('../src/chat/ready', () => ({ CHAT_READY: true }));

const [first, second] = SAMPLE_THREADS as [ThreadSummary, ThreadSummary];
const answer = (data: unknown) => ({ ok: true, data });

type Answers = Record<string, (payload: Record<string, unknown>) => unknown>;
async function openApp(options: MockBridgeOptions = {}, answers: Answers = {}) {
  const pushes = new Set<(v: unknown) => void>();
  const mock = createMockBridge({ threads: SAMPLE_THREADS, bots: SAMPLE_BOTS, ...options });
  const invoke = vi.fn((channel: string, payload: Record<string, unknown>) => {
    const own = answers[channel]?.(payload);
    return own === undefined ? mock.invoke(channel as never, payload as never) : Promise.resolve(own);
  });
  const user = userEvent.setup();
  render(<App bridge={{ ...mock, invoke } as unknown as typeof mock} />);
  const list = await screen.findByRole('list', { name: en.threadsNav });
  return { user, mock, invoke, pushes, list };
}
const recent = () => screen.getByRole('list', { name: en.threadsNav });
const rowOf = (title: string) => within(recent()).getByRole('button', { name: (name) => name.includes(title) && !name.startsWith(en.chatRowMore.split('{')[0] as string) });
const more = (title: string) => within(recent()).getByRole('button', { name: fillTemplate(en.chatRowMore, { name: title }) });
async function choose(user: ReturnType<typeof userEvent.setup>, title: string, item: string) {
  await user.click(more(title));
  await user.click(screen.getByRole('menuitem', { name: item }));
}

describe("a chat's row", () => {
  it('opens its menu from the button, the right button and Shift+F10', async () => {
    const { user } = await openApp();
    await user.click(more(first.title));
    expect(screen.getAllByRole('menuitem').map((e) => e.textContent)).toEqual([en.chatRename, en.chatPin, en.chatArchive, en.chatSaveFile, en.chatDelete]);
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('menu')).not.toBeInTheDocument();
    fireEvent.contextMenu(rowOf(first.title));
    expect(screen.getByRole('menuitem', { name: en.chatRename })).toHaveFocus();
    await user.keyboard('{Escape}');
    act(() => rowOf(second.title).focus());
    await user.keyboard('{Shift>}{F10}{/Shift}');
    expect(screen.getByRole('menu', { name: fillTemplate(en.chatRowMore, { name: second.title }) })).toBeInTheDocument();
  });

  it('is renamed in place: Enter saves, Escape keeps the old name', async () => {
    const { user, invoke } = await openApp();
    await choose(user, first.title, en.chatRename);
    const box = () => screen.getByRole('textbox', { name: fillTemplate(en.chatRenameLabel, { name: first.title }) });
    expect(box()).toHaveFocus();
    await user.keyboard('Half a name{Escape}');
    expect(rowOf(first.title)).toBeInTheDocument();
    expect(invoke).not.toHaveBeenCalledWith('thread.rename', expect.anything());
    await choose(user, first.title, en.chatRename);
    await user.keyboard('Shop prices{Enter}');
    expect(invoke).toHaveBeenCalledWith('thread.rename', { threadId: first.id, title: 'Shop prices' });
    await waitFor(() => expect(rowOf('Shop prices')).toHaveFocus());
  });

  it('has the focus after its new name is saved, also when a frame is drawn before the row is back', async () => {
    const { user } = await openApp();
    await choose(user, first.title, en.chatRename);
    const frame = vi.spyOn(window, 'requestAnimationFrame').mockImplementation((draw) => {
      draw(0);
      return 0;
    });
    await user.keyboard('Shop prices{Enter}');
    await waitFor(() => expect(rowOf('Shop prices')).toBeInTheDocument());
    frame.mockRestore();
    expect(rowOf('Shop prices')).toHaveFocus();
  });

  it('keeps the words and says so when a new name is not saved', async () => {
    const { user } = await openApp({}, { 'thread.rename': () => ({ ok: false, error: { code: 'INTERNAL' } }) });
    await choose(user, first.title, en.chatRename);
    await user.keyboard('Shop prices{Enter}');
    expect(await screen.findByRole('alert')).toHaveTextContent(en.chatRenameFailed);
    expect(screen.getByDisplayValue('Shop prices')).toHaveFocus();
  });

  it('pins a chat to the top and says it is pinned', async () => {
    const { user } = await openApp();
    await choose(user, second.title, en.chatPin);
    await waitFor(() => expect(within(recent()).getAllByTestId('thread-title')[0]).toHaveTextContent(`${en.chatPinned}: ${second.title}`));
    await user.click(more(second.title));
    expect(screen.getByRole('menuitem', { name: en.chatUnpin })).toBeInTheDocument();
  });

  it('archives a chat, and brings it back from the notice', async () => {
    const { user } = await openApp();
    await choose(user, second.title, en.chatArchive);
    await waitFor(() => expect(within(recent()).queryByText(second.title)).not.toBeInTheDocument());
    await user.click(screen.getByRole('button', { name: fillTemplate(en.chatGoneUndoOne, { name: second.title }) }));
    await waitFor(() => expect(rowOf(second.title)).toHaveFocus());
  });

  it('leaves an open chat that is archived, from its row and from its own menu', async () => {
    const { user } = await openApp();
    for (const chat of [first, second]) {
      await user.click(rowOf(chat.title));
      const heading = await screen.findByRole('heading', { name: chat.title });
      if (chat === first) await choose(user, chat.title, en.chatArchive);
      else {
        await user.click(screen.getByRole('button', { name: en.chatMore }));
        await user.click(screen.getByRole('menuitem', { name: en.chatArchive }));
      }
      await waitFor(() => expect(within(recent()).queryByText(chat.title)).not.toBeInTheDocument());
      expect(heading).not.toBeInTheDocument();
      expect(document.querySelector('[data-new-chat]')).toHaveAttribute('aria-current', 'page');
      expect(document.activeElement).not.toBe(document.body);
    }
  });

  it('takes the notice of an archived chat away once the chat is in the list again', async () => {
    const { user, mock } = await openApp();
    const undo = () => screen.queryByRole('button', { name: fillTemplate(en.chatGoneUndoOne, { name: second.title }) });
    for (let time = 0; time < 2; time += 1) {
      await choose(user, second.title, en.chatArchive);
      await waitFor(() => expect(within(recent()).queryByText(second.title)).not.toBeInTheDocument());
      expect(undo()).toBeInTheDocument();
      // A message in it, from anywhere, brings it back, and the lists are read again.
      await act(() => mock.invoke('thread.archive', { threadId: second.id, archived: false } as never));
      await choose(user, first.title, time === 0 ? en.chatPin : en.chatUnpin);
      await waitFor(() => expect(within(recent()).getByText(second.title)).toBeInTheDocument());
      expect(undo()).not.toBeInTheDocument();
    }
  });

  it('says so when a pin did not work', async () => {
    const { user } = await openApp({}, { 'thread.pin': () => ({ ok: false, error: { code: 'INTERNAL' } }) });
    await choose(user, second.title, en.chatPin);
    expect(await screen.findByText((_, el) => el?.className === 'suhail-note-text' && el.textContent === fillTemplate(en.chatChangeFailed, { name: second.title }))).toBeInTheDocument();
  });

  it('saves a chat as a file of the kind picked', async () => {
    const { user, invoke } = await openApp();
    await choose(user, first.title, en.chatSaveFile);
    const dialog = screen.getByRole('dialog', { name: en.chatSaveTitle });
    expect(within(dialog).getByRole('radio', { name: en.chatSavePdf })).toHaveFocus();
    await user.click(within(dialog).getByRole('radio', { name: en.chatSaveMd }));
    await user.click(within(dialog).getByRole('checkbox', { name: en.chatSaveSteps }));
    await user.click(within(dialog).getByRole('button', { name: en.chatSaveGo }));
    expect(invoke).toHaveBeenCalledWith('thread.export', { threadId: first.id, format: 'md', steps: true });
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(more(first.title)).toHaveFocus();
  });

  it('keeps the dialog up when the person closed the window that asks where', async () => {
    const { user } = await openApp({}, { 'thread.export': () => answer({ saved: false }) });
    await choose(user, first.title, en.chatSaveFile);
    await user.click(screen.getByRole('button', { name: en.chatSaveGo }));
    await waitFor(() => expect(screen.getByRole('button', { name: en.chatSaveGo })).toBeEnabled());
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });
});

describe('deleting a chat', () => {
  const info = (over: Record<string, unknown>) => ({ 'thread.deleteInfo': () => answer({ running: false, helpers: 0, copy: null, facts: 0, routine: null, ...over }) });

  it('names what goes with it, the unsaved changes of its git copy first, and what stays', async () => {
    const { user, invoke } = await openApp({}, info({ running: true, helpers: 2, copy: { unsaved: true }, facts: 1, routine: 'Morning brief' }));
    await choose(user, first.title, en.chatDelete);
    const dialog = screen.getByRole('dialog', { name: fillTemplate(en.chatDeleteTitle, { name: first.title }) });
    const lines = await waitFor(() => {
      const all = within(dialog).getAllByRole('listitem').map((e) => e.textContent);
      expect(all).toHaveLength(4);
      return all;
    });
    expect(lines[0]).toBe(en.chatDeleteUnsaved);
    expect(lines).toContain(fillTemplate(en.chatDeleteHelpers, { count: '2' }));
    expect(lines[3]).toContain('Morning brief');
    expect(dialog).toHaveTextContent(en.chatDeleteStays);
    await user.click(within(dialog).getByRole('checkbox', { name: en.chatDeleteFact }));
    await user.click(within(dialog).getByRole('button', { name: en.chatDeleteYes }));
    expect(invoke).toHaveBeenCalledWith('thread.delete', { threadId: first.id, forgetFacts: true });
  });

  it('says for a plain chat what goes before what stays', async () => {
    const { user } = await openApp({}, info({}));
    await choose(user, first.title, en.chatDelete);
    const words = screen.getByRole('dialog').textContent ?? '';
    expect(words).toMatch(/What goes: every message in this chat, and its steps\./);
    expect(words.indexOf(en.chatDeleteGoes)).toBeLessThan(words.indexOf(en.chatDeleteStays));
  });

  it('starts on Keep it, and Escape deletes nothing', async () => {
    const { user, invoke } = await openApp();
    await choose(user, first.title, en.chatDelete);
    expect(screen.getByRole('button', { name: en.chatDeleteNo })).toHaveFocus();
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(more(first.title)).toHaveFocus();
    expect(invoke).not.toHaveBeenCalledWith('thread.delete', expect.anything());
  });

  it('moves the focus to the next chat, says it with Undo in reach of the keyboard, and gives it back to the chat Undo brought back', async () => {
    const { user, invoke } = await openApp();
    const titles = within(recent()).getAllByTestId('thread-title').map((e) => e.textContent ?? '');
    await choose(user, titles[0] as string, en.chatDelete);
    await waitFor(() => expect(screen.getByRole('button', { name: en.chatDeleteYes })).toBeEnabled());
    await user.click(screen.getByRole('button', { name: en.chatDeleteYes }));
    await waitFor(() => expect(within(recent()).queryByText(titles[0] as string)).not.toBeInTheDocument());
    expect(rowOf(titles[1] as string)).toHaveFocus();
    const notice = within(screen.getByRole('region', { name: en.chatGoneLabel }));
    expect(notice.getByRole('status')).toHaveTextContent(fillTemplate(en.chatGoneDeleted, { name: titles[0] as string }));
    const undo = notice.getByRole('button', { name: fillTemplate(en.chatGoneUndoOne, { name: titles[0] as string }) });
    act(() => undo.focus());
    await user.keyboard('{Enter}');
    expect(invoke).toHaveBeenCalledWith('thread.restore', { threadId: SAMPLE_THREADS.find((x) => x.title === titles[0])?.id });
    await waitFor(() => expect(rowOf(titles[0] as string)).toHaveFocus());
    expect(screen.queryByRole('region', { name: en.chatGoneLabel })).not.toBeInTheDocument();
  });

  it('goes Home when the open chat is deleted', async () => {
    const { user } = await openApp();
    await user.click(rowOf(first.title));
    await screen.findByRole('heading', { level: 2, name: first.title });
    await choose(user, first.title, en.chatDelete);
    await waitFor(() => expect(screen.getByRole('button', { name: en.chatDeleteYes })).toBeEnabled());
    await user.click(screen.getByRole('button', { name: en.chatDeleteYes }));
    expect(await screen.findByRole('heading', { level: 2, name: en.galaxyHomeTitle })).toBeInTheDocument();
  });

  it('keeps the chat and says so when main refuses, and says what it could not check', async () => {
    const { user } = await openApp({}, { 'thread.deleteInfo': () => ({ ok: false, error: { code: 'INTERNAL' } }), 'thread.delete': () => ({ ok: false, error: { code: 'BUSY' } }) });
    await choose(user, first.title, en.chatDelete);
    expect(await screen.findByText(en.chatDeleteUnknown)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: en.chatDeleteYes }));
    expect(await screen.findByRole('alert')).toHaveTextContent(en.chatDeleteFailed);
    expect(within(recent()).getByText(first.title)).toBeInTheDocument();
  });

  it('is in the open chat too', async () => {
    const { user } = await openApp();
    await user.click(rowOf(first.title));
    await screen.findByRole('heading', { level: 2, name: first.title });
    await user.click(screen.getByRole('button', { name: en.chatMore }));
    await user.click(screen.getByRole('menuitem', { name: en.chatRename }));
    await user.keyboard('Shop prices{Enter}');
    expect(await screen.findByRole('heading', { level: 2, name: 'Shop prices' })).toBeInTheDocument();
  });
});

describe('the time to undo', () => {
  beforeEach(() => vi.useFakeTimers({ shouldAdvanceTime: true }));
  afterEach(() => vi.useRealTimers());

  it('ends the notice when the chat can no longer come back', async () => {
    const { user } = await openApp();
    await choose(user, second.title, en.chatDelete);
    await waitFor(() => expect(screen.getByRole('button', { name: en.chatDeleteYes })).toBeEnabled());
    await user.click(screen.getByRole('button', { name: en.chatDeleteYes }));
    await screen.findByRole('region', { name: en.chatGoneLabel });
    await act(() => vi.advanceTimersByTimeAsync(30_100));
    expect(screen.queryByRole('region', { name: en.chatGoneLabel })).not.toBeInTheDocument();
  });
});

describe('eighty chats', () => {
  const many = Array.from({ length: 80 }, (_, i) => ({
    ...first,
    id: `11111111-0000-4000-8000-${String(i).padStart(12, '0')}`,
    title: `Chat ${i}`,
    updatedAt: new Date(Date.UTC(2026, 11, 24, 0, 0, 80 - i)).toISOString(),
    ...(i === 40 && { pinnedAt: '2026-12-24T01:00:00.000Z' }),
    ...(i === 60 && { pinnedAt: '2026-12-24T02:00:00.000Z' }),
  }));

  it('puts the last pinned first and keeps the order of the rest', () => {
    expect(pinsFirst(many).slice(0, 4).map((t) => t.title)).toEqual(['Chat 60', 'Chat 40', 'Chat 0', 'Chat 1']);
  });

  it('keeps Ctrl+1 to 9 in the order on screen', async () => {
    const { user } = await openApp({ threads: many });
    expect(within(recent()).getAllByTestId('thread-title')).toHaveLength(80);
    await user.keyboard('{Control>}1{/Control}');
    expect(await screen.findByRole('heading', { level: 2, name: 'Chat 60' })).toBeInTheDocument();
    await user.keyboard('{Control>}3{/Control}');
    expect(await screen.findByRole('heading', { level: 2, name: 'Chat 0' })).toBeInTheDocument();
  });
});

describe('search in all chats', () => {
  const long = Array.from({ length: 450 }, (_, i) => ({ role: i % 2 ? ('assistant' as const) : ('user' as const), text: i === 20 ? 'The invoice total is 420' : `message ${i}` }));
  const openPalette = async (user: ReturnType<typeof userEvent.setup>) => {
    await user.keyboard('{Control>}k{/Control}');
    return screen.getByRole('combobox');
  };

  it('shows what was said under the commands from two letters on, and opens the chat at the message', async () => {
    const { user, invoke } = await openApp({ messages: { [first.id]: long } });
    await openPalette(user);
    await user.keyboard('i');
    await new Promise((r) => setTimeout(r, 200));
    expect(invoke).not.toHaveBeenCalledWith('thread.search', expect.anything());
    await user.keyboard('nvoice total');
    const hit = await screen.findByRole('option', { name: /The invoice total is 420/ });
    expect(within(hit).getByText('invoice total').tagName).toBe('MARK');
    expect(invoke.mock.calls.filter(([c]) => c === 'thread.search')).toHaveLength(1);
    await user.keyboard('{Enter}');
    const row = await waitFor(() => {
      const found = document.querySelector<HTMLElement>('[data-found]');
      expect(found).toHaveTextContent('The invoice total is 420');
      return found as HTMLElement;
    });
    expect(row).toHaveFocus();
    // Older pages came in up to the message, so the chat has no hole.
    expect(row).toHaveAttribute('aria-posinset', '21');
  });

  it('drops an answer to words that are no longer in the box', async () => {
    const waits: ((v: unknown) => void)[] = [];
    const { user } = await openApp({}, { 'thread.search': () => new Promise((r) => waits.push(r)) });
    const hit = (snippet: string) => answer({ hits: [{ threadId: first.id, title: first.title, messageId: 'm', role: 'assistant', snippet, at: first.updatedAt, archived: false }] });
    await openPalette(user);
    await user.keyboard('qzx');
    await waitFor(() => expect(waits).toHaveLength(1));
    expect(screen.getByText(en.chatFoundLooking)).toBeInTheDocument();
    await user.keyboard('w');
    await waitFor(() => expect(waits).toHaveLength(2));
    await act(async () => waits[1]?.(hit('qzxw new')));
    await act(async () => waits[0]?.(hit('qzx old')));
    expect(screen.getByRole('option')).toHaveTextContent('qzxw new');
  });

  it('says so when the search failed', async () => {
    const { user } = await openApp({}, { 'thread.search': () => ({ ok: false, error: { code: 'INTERNAL' } }) });
    await openPalette(user);
    await user.keyboard('qzx');
    expect(await screen.findByText(en.chatFoundFailed)).toBeInTheDocument();
  });
});

describe('Settings: archived chats', () => {
  const away = (i: number): ThreadSummary => ({ ...first, id: `22222222-0000-4000-8000-${String(i).padStart(12, '0')}`, title: `Old ${i}`, archivedAt: `2026-12-${10 + i}T09:00:00.000Z` });

  it('lists the archived chats, the last one put away on top, and brings one back', async () => {
    const user = userEvent.setup();
    render(<ArchivedChats bridge={createMockBridge({ threads: [away(1), away(2), second] })} />);
    const names = () => screen.queryAllByRole('listitem').map((e) => e.querySelector('bdi')?.textContent);
    await waitFor(() => expect(names()).toEqual(['Old 2', 'Old 1']));
    await user.click(screen.getByRole('button', { name: fillTemplate(en.chatArchivedBackOne, { name: 'Old 2' }) }));
    await waitFor(() => expect(names()).toEqual(['Old 1']));
    expect(screen.getByRole('status')).toHaveTextContent('Old 2');
    expect(screen.getByRole('button', { name: fillTemplate(en.chatArchivedBackOne, { name: 'Old 1' }) })).toHaveFocus();
  });

  it('finds one by its name where there are many', async () => {
    const user = userEvent.setup();
    render(<ArchivedChats bridge={createMockBridge({ threads: Array.from({ length: 9 }, (_, i) => away(i + 1)) })} />);
    const find = await screen.findByRole('searchbox', { name: en.chatArchivedSearch });
    await user.type(find, 'old 7');
    expect(screen.getAllByRole('listitem')).toHaveLength(1);
    await user.type(find, 'zz');
    expect(screen.getByRole('status')).toHaveTextContent('old 7zz');
  });

  it('says there are none, and says when they could not be read', async () => {
    const { unmount } = render(<ArchivedChats bridge={createMockBridge({ threads: [second] })} />);
    expect(await screen.findByText(en.chatArchivedEmpty)).toBeInTheDocument();
    unmount();
    const bridge = { ...createMockBridge(), invoke: () => Promise.resolve({ ok: false, error: { code: 'INTERNAL' } }) } as unknown as ReturnType<typeof createMockBridge>;
    render(<ArchivedChats bridge={bridge} />);
    expect(await screen.findByRole('alert')).toHaveTextContent(en.chatArchivedFailed);
  });
});
