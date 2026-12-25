import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, createEvent, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ChatView } from '../src/chat/ChatView';
import { LONG_PASTE } from '../src/chat/Composer';
import type { MajarraBridge, ThreadSummary } from '../src/bridge';
import { createMockBridge, SAMPLE_THREADS, type MockBridge } from '../src/mockBridge';
import en from '../src/i18n/en.json';

vi.mock('../src/chat/ready', () => ({ CHAT_READY: true }));

const THREAD = SAMPLE_THREADS[1] as ThreadSummary;
const fill = (template: string, values: Record<string, string>) => template.replace(/\{(\w+)\}/g, (_, k: string) => values[k] ?? '');

beforeEach(() => localStorage.clear());

type Override = (payload: Record<string, unknown>) => unknown;
/** The mock, with some channels answered here, and every call kept. */
function bridged(answers: Record<string, Override> = {}, options: Parameters<typeof createMockBridge>[0] = {}) {
  const mock: MockBridge = createMockBridge({ threads: SAMPLE_THREADS, reply: 'manual', ...options });
  const calls: { channel: string; payload: Record<string, unknown> }[] = [];
  const invoke = (channel: Parameters<MajarraBridge['invoke']>[0], payload: never) => {
    calls.push({ channel, payload });
    const own = answers[channel];
    return own ? Promise.resolve(own(payload)) : mock.invoke(channel, payload);
  };
  const bridge: MajarraBridge = { ...mock, invoke: invoke as MajarraBridge['invoke'] };
  return { mock, bridge, calls, asked: (channel: string) => calls.filter((c) => c.channel === channel).map((c) => c.payload) };
}

async function open(answers: Record<string, Override> = {}, options: Parameters<typeof createMockBridge>[0] = {}) {
  const b = bridged(answers, options);
  render(<ChatView bridge={b.bridge} threadId={THREAD.id} />);
  const box = await screen.findByRole<HTMLTextAreaElement>('textbox', { name: en.chatPromptLabel });
  await waitFor(() => expect(screen.queryByText(en.chatLoading)).toBeNull());
  return { ...b, box, user: userEvent.setup() };
}

const paste = (box: HTMLElement, text: string) => {
  const event = createEvent.paste(box, { clipboardData: { files: [], getData: () => text } });
  fireEvent(box, event);
  return event;
};

describe('@ in the message box', () => {
  it('in an email address opens nothing', async () => {
    const { box, user } = await open();
    await user.type(box, 'write to someone@example');
    expect(screen.queryByRole('listbox')).toBeNull();
  });

  it('attaches a file of the chat by its name', async () => {
    const { box, user, asked } = await open();
    await user.type(box, 'look at @notes');
    await user.click(await screen.findByRole('option', { name: /notes\.md/ }));
    expect(await screen.findByRole('list', { name: en.chatAttachedLabel })).toHaveTextContent('notes.md');
    expect(asked('attach.file')).toHaveLength(1);
    expect(box).toHaveValue('look at ');
    expect(box).toHaveFocus();
  });

  it('attaches another chat, never the one that is open', async () => {
    const { box, user, asked } = await open();
    const other = SAMPLE_THREADS[0] as ThreadSummary;
    await user.type(box, `@${other.title.slice(0, 6)}`);
    await user.click(await screen.findByRole('option', { name: new RegExp(other.title) }));
    await waitFor(() => expect(asked('attach.chat')).toEqual([{ threadId: other.id }]));
    await user.clear(box);
    await user.type(box, `@${THREAD.title}`);
    await waitFor(() => expect(asked('attach.find').at(-1)).toMatchObject({ query: THREAD.title }));
    expect(screen.queryByRole('option', { name: THREAD.title })).toBeNull();
  });

  it('picks a model with the keys, and the words before it stay', async () => {
    const { box, user, mock } = await open();
    await user.type(box, 'hello @haiku');
    expect(await screen.findByRole('option', { name: new RegExp(en.chatModelHaiku) })).toHaveAttribute('aria-selected', 'true');
    await user.keyboard('{Enter}');
    await waitFor(() => expect(mock.modelSets).toEqual([{ threadId: THREAD.id, model: 'haiku' }]));
    expect(box).toHaveValue('hello ');
    expect(mock.sent).toEqual([]);
  });

  it('with nothing that fits, Enter sends the words as they are', async () => {
    const { box, user, mock } = await open();
    await user.type(box, 'ask @zzqq{Enter}');
    await waitFor(() => expect(mock.sent.at(-1)).toMatchObject({ text: 'ask @zzqq' }));
  });

  it('Escape shuts it until the next @, and stops nothing', async () => {
    const { box, user } = await open();
    await user.type(box, '@');
    await screen.findByRole('listbox');
    const escaped = vi.fn();
    window.addEventListener('keydown', escaped);
    await user.keyboard('{Escape}');
    window.removeEventListener('keydown', escaped);
    expect(escaped).not.toHaveBeenCalled();
    expect(screen.queryByRole('listbox')).toBeNull();
    await user.keyboard('o');
    expect(screen.queryByRole('listbox')).toBeNull();
    await user.keyboard(' @o');
    expect(await screen.findByRole('listbox')).toBeInTheDocument();
  });
});

describe('a long paste', () => {
  const LONG = 'a'.repeat(LONG_PASTE + 1);

  it('becomes an attachment, keeps the text already typed and is undone with one Ctrl+Z', async () => {
    const { box, user, asked } = await open();
    await user.type(box, 'sum this up');
    expect(paste(box, LONG).defaultPrevented).toBe(true);
    const list = await screen.findByRole('list', { name: en.chatAttachedLabel });
    expect(list).toHaveTextContent(en.chatPasteName);
    expect(asked('attach.text')).toEqual([{ name: en.chatPasteName, text: LONG }]);
    expect(box).toHaveValue('sum this up');
    await user.keyboard('{Control>}z{/Control}');
    expect(screen.queryByRole('list', { name: en.chatAttachedLabel })).toBeNull();
    expect(box).toHaveValue('sum this up');
  });

  it('is held back when it holds a key, and goes along once the person says so', async () => {
    const KEYED = `ghp_${'a'.repeat(36)}\n${LONG}`;
    const { box, user, asked } = await open();
    await user.type(box, 'sum this up');
    paste(box, KEYED);
    expect(await screen.findByText(en.godHeldTitle)).toBeInTheDocument();
    expect(box).toHaveValue('sum this up');
    expect(screen.queryByRole('list', { name: en.chatAttachedLabel })).toBeNull();
    await user.click(screen.getByRole('button', { name: en.godSendAsIs }));
    expect(await screen.findByRole('list', { name: en.chatAttachedLabel })).toHaveTextContent(en.chatPasteName);
    expect(asked('attach.text')).toEqual([{ name: en.chatPasteName, text: KEYED }, { name: en.chatPasteName, text: KEYED, secretOk: true }]);
    expect(screen.queryByText(en.godHeldTitle)).toBeNull();
    expect(box).toHaveFocus();
  });

  it('that was held back is left behind when the message goes without it', async () => {
    const { box, user, asked } = await open();
    await user.type(box, 'sum this up');
    paste(box, `ghp_${'a'.repeat(36)}\n${LONG}`);
    await screen.findByText(en.godHeldTitle);
    await user.type(box, '{Enter}');
    await waitFor(() => expect(asked('thread.send')).toHaveLength(1));
    expect(screen.queryByText(en.godHeldTitle)).toBeNull();
  });

  it('goes in the message instead when the person says so', async () => {
    const { box, user } = await open();
    await user.type(box, 'sum up: ');
    paste(box, LONG);
    await user.click(await screen.findByRole('button', { name: en.chatPasteInstead }));
    expect(box).toHaveValue(`sum up: ${LONG}`);
    expect(screen.queryByRole('list', { name: en.chatAttachedLabel })).toBeNull();
    expect(box).toHaveFocus();
  });

  it('one that main does not take stays in the message', async () => {
    const { box } = await open({ 'attach.text': () => ({ ok: false, error: { code: 'INTERNAL' } }) });
    paste(box, LONG);
    await waitFor(() => expect(box).toHaveValue(LONG));
  });

  it('a shorter one is pasted as text', async () => {
    const { box, asked } = await open();
    expect(paste(box, 'a'.repeat(LONG_PASTE)).defaultPrevented).toBe(false);
    expect(asked('attach.text')).toEqual([]);
  });
});

describe('the keys Up and Down', () => {
  const messages = { [THREAD.id]: [{ role: 'user', text: 'first' }, { role: 'assistant', text: 'ok' }, { role: 'user', text: 'second' }, { role: 'assistant', text: 'ok' }] } as const;

  it('in an empty box, Up brings back the last messages and Down goes back', async () => {
    const { box, user, mock } = await open({}, { messages });
    await screen.findByText('second');
    await user.click(box);
    await user.keyboard('{ArrowUp}');
    expect(box).toHaveValue('second');
    await user.keyboard('{ArrowUp}{ArrowUp}');
    expect(box).toHaveValue('first');
    await user.keyboard('{ArrowDown}');
    expect(box).toHaveValue('second');
    await user.keyboard('{ArrowDown}');
    expect(box).toHaveValue('');
    expect(mock.sent).toEqual([]);
  });

  it('with text in the box, Up moves the cursor only', async () => {
    const { box, user } = await open({}, { messages });
    await screen.findByText('second');
    await user.type(box, 'my words');
    await user.keyboard('{ArrowUp}');
    expect(box).toHaveValue('my words');
    await user.clear(box);
    await user.keyboard('{ArrowUp}');
    await user.keyboard('!');
    await user.keyboard('{ArrowUp}');
    expect(box).toHaveValue('second!');
  });
});

describe('a message that waits', () => {
  const waitingRow = (text: string) => screen.getByText(text).closest('li') as HTMLElement;
  async function queued(answers: Record<string, Override> = {}) {
    const opened = await open(answers);
    const { box, user, mock } = opened;
    await user.type(box, 'go{Enter}');
    await waitFor(() => expect(mock.sent).toHaveLength(1));
    await user.type(box, 'then this{Enter}');
    await waitFor(() => expect(waitingRow('then this')).toBeInTheDocument());
    return opened;
  }

  it('can be edited in its place', async () => {
    const { user, asked } = await queued();
    await user.click(within(waitingRow('then this')).getByRole('button', { name: fill(en.chatQueueEditOne, { text: 'then this' }) }));
    const field = screen.getByRole('textbox', { name: en.chatQueueEditLabel });
    expect(field).toHaveFocus();
    await user.clear(field);
    await user.type(field, 'then that{Enter}');
    await waitFor(() => expect(waitingRow('then that')).toBeInTheDocument());
    expect(asked('thread.queue.edit')).toEqual([expect.objectContaining({ threadId: THREAD.id, text: 'then that' })]);
    expect(screen.queryByRole('textbox', { name: en.chatQueueEditLabel })).toBeNull();
  });

  it('that went out meanwhile says so, and the new words come to the box', async () => {
    const { box, user } = await queued({ 'thread.queue.edit': () => ({ ok: false, error: { code: 'NOT_FOUND' } }) });
    await user.click(screen.getByRole('button', { name: fill(en.chatQueueEditOne, { text: 'then this' }) }));
    await user.type(screen.getByRole('textbox', { name: en.chatQueueEditLabel }), ' too{Enter}');
    expect(await screen.findByText(en.chatQueueEditGone)).toBeInTheDocument();
    expect(box).toHaveValue('then this too');
  });

  it('with a key in it is held until the person says to send it as it is', async () => {
    const { user, asked } = await queued({
      'thread.queue.edit': (p) => (p.secretOk === true ? { ok: true, data: { queued: [{ id: p.id, text: p.text }] } } : { ok: false, error: { code: 'SECRET_IN_TEXT' } }),
    });
    await user.click(screen.getByRole('button', { name: fill(en.chatQueueEditOne, { text: 'then this' }) }));
    await user.type(screen.getByRole('textbox', { name: en.chatQueueEditLabel }), ' key{Enter}');
    await user.click(await screen.findByRole('button', { name: en.chatSecretAsIs }));
    await waitFor(() => expect(waitingRow('then this key')).toBeInTheDocument());
    expect(asked('thread.queue.edit').map((p) => p.secretOk)).toEqual([undefined, true]);
  });
});

describe('saved prompts', () => {
  const openPrompts = async (user: ReturnType<typeof userEvent.setup>) => {
    await user.click(screen.getByRole('button', { name: en.chatPlusMenu }));
    await user.click(screen.getByRole('menuitem', { name: en.chatPrompts }));
    return screen.findByRole('dialog', { name: en.chatPrompts });
  };

  it('put their words in the box and send nothing', async () => {
    const { box, user, mock } = await open();
    await user.type(box, 'Hi. ');
    const dialog = await openPrompts(user);
    await user.click(await within(dialog).findByRole('button', { name: /^Plain words/ }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(box).toHaveValue('Hi. Say that again in plain words.');
    expect(box).toHaveFocus();
    expect(mock.sent).toEqual([]);
  });

  it('are made from the words in the box, changed, and removed with a way back', async () => {
    const { box, user } = await open();
    await user.type(box, 'Check the links');
    const dialog = await openPrompts(user);
    await user.click(await within(dialog).findByRole('button', { name: en.chatPromptNew }));
    expect(within(dialog).getByRole('textbox', { name: en.chatPromptText })).toHaveValue('Check the links');
    await user.type(within(dialog).getByRole('textbox', { name: en.chatPromptName }), 'Links');
    await user.click(within(dialog).getByRole('button', { name: en.chatPromptSave }));
    expect(await within(dialog).findByRole('button', { name: /^Links/ })).toBeInTheDocument();
    await user.click(within(dialog).getByRole('button', { name: fill(en.chatPromptEdit, { name: 'Links' }) }));
    await user.clear(within(dialog).getByRole('textbox', { name: en.chatPromptName }));
    await user.type(within(dialog).getByRole('textbox', { name: en.chatPromptName }), 'Dead links{Enter}');
    await user.click(await within(dialog).findByRole('button', { name: fill(en.chatPromptRemove, { name: 'Dead links' }) }));
    await waitFor(() => expect(within(dialog).queryByRole('button', { name: /^Dead links/ })).toBeNull());
    await user.click(within(dialog).getByRole('button', { name: en.chatGoneUndo }));
    expect(await within(dialog).findByRole('button', { name: /^Dead links/ })).toBeInTheDocument();
  });

  it('say what they are for while there are none', async () => {
    const first = await open({ 'prompt.list': () => ({ ok: true, data: { prompts: [] } }) });
    expect(within(await openPrompts(first.user)).getByText(en.chatPromptsEmpty)).toBeInTheDocument();
    await act(async () => first.user.keyboard('{Escape}'));
  });

  it('that could not be read can be asked for again', async () => {
    let tries = 0;
    const { user, mock } = await open({ 'prompt.list': () => (++tries === 1 ? { ok: false, error: { code: 'INTERNAL' } } : mock.invoke('prompt.list', {} as never)) });
    const dialog = await openPrompts(user);
    await user.click(await within(dialog).findByRole('button', { name: en.retry }));
    expect(await within(dialog).findByRole('button', { name: /^Plain words/ })).toBeInTheDocument();
  });
});
