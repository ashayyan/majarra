import { describe, expect, it, vi } from 'vitest';
import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ChatView } from '../src/chat/ChatView';
import type { MajarraBridge, ThreadSummary } from '../src/bridge';
import { createMockBridge, SAMPLE_THREADS } from '../src/mockBridge';
import { ATTACH_FILES_MAX, addAttached, pickAttachments } from '../src/chat/attachments';
import en from '../src/i18n/en.json';

const THREAD = SAMPLE_THREADS[1] as ThreadSummary;
const PLAN = '11111111-1111-4111-8111-111111111111';
const LONG = '22222222-2222-4222-8222-222222222222';

const fill = (template: string, values: Record<string, string>) => template.replace(/\{(\w+)\}/g, (_, k: string) => values[k] ?? '');

function bridgeWithFiles() {
  return createMockBridge({
    threads: SAMPLE_THREADS,
    messages: { [THREAD.id]: [{ role: 'user', text: 'What is the plan?' }] },
    reply: 'manual',
    attachPick: {
      files: [
        { id: PLAN, name: 'plan.md' },
        { id: LONG, name: 'long.txt', cut: true },
      ],
      refused: [{ name: 'song.mp3', reason: 'not_text' }],
    },
  });
}

/** The same bridge, with one channel answering an error code instead. */
function failing(bridge: MajarraBridge, channel: string, code: string): MajarraBridge {
  return {
    ...bridge,
    invoke: (async (ch: string, payload: unknown) =>
      ch === channel ? { ok: false, error: { code, message: 'x' } } : bridge.invoke(ch as never, payload as never)) as MajarraBridge['invoke'],
  };
}

/** Attach > Files…, the composer's own menu (composer audit). */
async function attachFilesVia(user: ReturnType<typeof userEvent.setup>) {
  await user.click(screen.getByRole('button', { name: en.chatPlusMenu }));
  await user.click(await screen.findByRole('menuitem', { name: en.chatAttachFiles }));
}

async function openChat(bridge: MajarraBridge) {
  render(<ChatView bridge={bridge} threadId={THREAD.id} />);
  await screen.findByRole('list', { name: en.chatMessages });
  return userEvent.setup();
}

describe('attach files in the chat box (P12-O3)', () => {
  it('lists picked files, names the refused ones and says they are outside text', async () => {
    const user = await openChat(bridgeWithFiles());
    await attachFilesVia(user);
    const list = await screen.findByRole('list', { name: en.chatAttachedLabel });
    const items = within(list).getAllByRole('listitem');
    expect(items.map((i) => i.textContent)).toEqual([
      'plan.mdMD×',
      `long.txtTXT, ${en.chatAttachCut}×`,
    ]);
    expect(screen.getByText(en.chatAttachNote)).toBeInTheDocument();
    expect(screen.getByText(fill(en.chatAttachRefused, { names: '\u2068song.mp3\u2069' }))).toBeInTheDocument();
  });

  it('sends the kept files by id with the message, then clears them', async () => {
    const bridge = bridgeWithFiles();
    const user = await openChat(bridge);
    await attachFilesVia(user);
    await user.click(await screen.findByRole('button', { name: fill(en.chatAttachRemove, { name: 'long.txt' }) }));
    await user.click(screen.getByRole('textbox', { name: en.msgFromYou }));
    await user.keyboard('Summarise this{Enter}');
    await waitFor(() => expect(bridge.sent.at(-1)).toEqual({ threadId: THREAD.id, text: 'Summarise this', attachments: [PLAN] }));
    expect(screen.queryByRole('list', { name: en.chatAttachedLabel })).toBeNull();
  });

  it('sends no attachments field when nothing is attached', async () => {
    const bridge = bridgeWithFiles();
    const user = await openChat(bridge);
    await user.click(screen.getByRole('textbox', { name: en.msgFromYou }));
    await user.keyboard('hello{Enter}');
    await waitFor(() => expect(bridge.sent.at(-1)).toEqual({ threadId: THREAD.id, text: 'hello' }));
  });

  it('says so when the picker could not open', async () => {
    const user = await openChat(failing(bridgeWithFiles(), 'attach.pick', 'UNAVAILABLE'));
    await attachFilesVia(user);
    expect(await screen.findByText(en.chatAttachFailed)).toBeInTheDocument();
  });

  it('drops the files and says to attach again when main no longer keeps them', async () => {
    const user = await openChat(failing(bridgeWithFiles(), 'thread.send', 'NOT_FOUND'));
    await attachFilesVia(user);
    await screen.findByRole('list', { name: en.chatAttachedLabel });
    await user.click(screen.getByRole('textbox', { name: en.msgFromYou }));
    await user.keyboard('Summarise{Enter}');
    expect(await screen.findByText(en.chatAttachGone)).toBeInTheDocument();
    expect(screen.queryByRole('list', { name: en.chatAttachedLabel })).toBeNull();
  });

  it('keeps the files with the message when sending is refused for another reason', async () => {
    const user = await openChat(failing(bridgeWithFiles(), 'thread.send', 'BUSY'));
    await attachFilesVia(user);
    await screen.findByRole('list', { name: en.chatAttachedLabel });
    await user.click(screen.getByRole('textbox', { name: en.msgFromYou }));
    await user.keyboard('Summarise{Enter}');
    expect(await screen.findByRole('list', { name: en.chatAttachedLabel })).toBeInTheDocument();
  });
});

describe('attachment answers (P12-O3)', () => {
  it('keeps only well-formed files and refusals', async () => {
    const bridge = {
      invoke: async () => ({
        ok: true,
        data: {
          files: [{ id: PLAN, name: 'a.txt' }, { id: 'C:\\x\\a.txt', name: 'a.txt' }, { id: LONG, name: '' }],
          refused: [{ name: 'b.bin', reason: 'not_text' }, { name: 'c', reason: 'odd' }],
        },
      }),
    } as unknown as MajarraBridge;
    expect(await pickAttachments(bridge)).toEqual({ ok: true, files: [{ id: PLAN, name: 'a.txt' }], refused: [{ name: 'b.bin', reason: 'not_text' }] });
  });

  it('adds without repeats and up to the limit', () => {
    const one = { id: PLAN, name: 'a' };
    expect(addAttached([one], [one, { id: LONG, name: 'b' }])).toEqual([one, { id: LONG, name: 'b' }]);
    const many = Array.from({ length: ATTACH_FILES_MAX + 3 }, (_, i) => ({ id: `${i}`, name: `${i}` }));
    expect(addAttached([], many)).toHaveLength(ATTACH_FILES_MAX);
  });

  it('has every line in English too', () => {
    for (const key of ['chatAttach', 'chatAttachNote', 'chatAttachRefused', 'chatAttachGone'] as const) expect(en[key]).toBeTruthy();
  });

  it('Goal mode takes no files: it says so and keeps the files and the words', async () => {
    const bridge = bridgeWithFiles();
    const invoke = vi.fn(bridge.invoke);
    const user = await openChat(Object.create(bridge, { invoke: { value: invoke } }) as MajarraBridge);
    await attachFilesVia(user);
    await screen.findByRole('list', { name: en.chatAttachedLabel });
    await user.click(screen.getByRole('button', { name: en.agentsGoalMode }));
    const box = screen.getByRole('textbox', { name: en.msgFromYou });
    await user.type(box, 'Summarise these');
    await user.click(screen.getByRole('button', { name: en.agentsGoalSend }));
    expect(await screen.findByText(en.agentsGoalFiles)).toBeInTheDocument();
    expect(invoke.mock.calls.some(([channel]) => String(channel).startsWith('job.start'))).toBe(false);
    expect(box).toHaveValue('Summarise these');
    expect(within(screen.getByRole('list', { name: en.chatAttachedLabel })).getAllByRole('listitem')).toHaveLength(2);
  });

  it('a message with files that failed asks for them again instead of going without them', async () => {
    const bridge = bridgeWithFiles();
    const user = await openChat(bridge);
    await attachFilesVia(user);
    await screen.findByRole('list', { name: en.chatAttachedLabel });
    await user.type(screen.getByRole('textbox', { name: en.msgFromYou }), 'Summarise this{Enter}');
    await waitFor(() => expect(bridge.sent).toHaveLength(1));
    act(() => bridge.emit({ threadId: THREAD.id, event: { runId: 'r', seq: 0, type: 'error', code: 'NETWORK', message: 'x', retryable: true } }));
    await user.click(await screen.findByRole('button', { name: en.chatSendAgain }));
    expect(bridge.sent).toHaveLength(1);
    expect(screen.getByRole('textbox', { name: en.msgFromYou })).toHaveValue('Summarise this');
    expect(screen.getByText(en.chatAttachGone)).toBeInTheDocument();
  });
});
