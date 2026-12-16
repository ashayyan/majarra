import { describe, expect, it } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ChatView } from '../src/chat/ChatView';
import type { MajarraBridge, ThreadSummary } from '../src/bridge';
import { createMockBridge, SAMPLE_THREADS } from '../src/mockBridge';
import { ATTACH_FILES_MAX, addAttached, pickAttachments } from '../src/chat/attachments';
import ar from '../src/i18n/ar.json';
import en from '../src/i18n/en.json';

const THREAD = SAMPLE_THREADS[0] as ThreadSummary;
const PLAN = '11111111-1111-4111-8111-111111111111';
const LONG = '22222222-2222-4222-8222-222222222222';

const fill = (template: string, values: Record<string, string>) => template.replace(/\{(\w+)\}/g, (_, k: string) => values[k] ?? '');

function bridgeWithFiles() {
  return createMockBridge({
    threads: SAMPLE_THREADS,
    messages: { [THREAD.id]: [{ role: 'user', text: 'وش الخطة؟' }] },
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
  await user.click(screen.getByRole('button', { name: ar.chatAttachMenu }));
  await user.click(await screen.findByRole('menuitem', { name: ar.chatAttachFiles }));
}

async function openChat(bridge: MajarraBridge) {
  render(<ChatView bridge={bridge} threadId={THREAD.id} />);
  await screen.findByRole('list', { name: 'الرسائل' });
  return userEvent.setup();
}

describe('attach files in the chat box (P12-O3)', () => {
  it('lists picked files, names the refused ones and says they are outside text', async () => {
    const user = await openChat(bridgeWithFiles());
    await attachFilesVia(user);
    const list = await screen.findByRole('list', { name: ar.chatAttachedLabel });
    const items = within(list).getAllByRole('listitem');
    expect(items.map((i) => i.textContent)).toEqual([
      `plan.md${ar.chatAttachRemoveShort}`,
      `long.txt${ar.chatAttachCut}${ar.chatAttachRemoveShort}`,
    ]);
    expect(screen.getByText(ar.chatAttachNote)).toBeInTheDocument();
    expect(screen.getByText(fill(ar.chatAttachRefused, { names: '\u2068song.mp3\u2069' }))).toBeInTheDocument();
  });

  it('sends the kept files by id with the message, then clears them', async () => {
    const bridge = bridgeWithFiles();
    const user = await openChat(bridge);
    await attachFilesVia(user);
    await user.click(await screen.findByRole('button', { name: fill(ar.chatAttachRemove, { name: 'long.txt' }) }));
    await user.click(screen.getByRole('textbox', { name: 'رسالتك' }));
    await user.keyboard('لخّص هذا{Enter}');
    await waitFor(() => expect(bridge.sent.at(-1)).toEqual({ threadId: THREAD.id, text: 'لخّص هذا', attachments: [PLAN] }));
    expect(screen.queryByRole('list', { name: ar.chatAttachedLabel })).toBeNull();
  });

  it('sends no attachments field when nothing is attached', async () => {
    const bridge = bridgeWithFiles();
    const user = await openChat(bridge);
    await user.click(screen.getByRole('textbox', { name: 'رسالتك' }));
    await user.keyboard('مرحبا{Enter}');
    await waitFor(() => expect(bridge.sent.at(-1)).toEqual({ threadId: THREAD.id, text: 'مرحبا' }));
  });

  it('says so when the picker could not open', async () => {
    const user = await openChat(failing(bridgeWithFiles(), 'attach.pick', 'UNAVAILABLE'));
    await attachFilesVia(user);
    expect(await screen.findByText(ar.chatAttachFailed)).toBeInTheDocument();
  });

  it('drops the files and says to attach again when main no longer keeps them', async () => {
    const user = await openChat(failing(bridgeWithFiles(), 'thread.send', 'NOT_FOUND'));
    await attachFilesVia(user);
    await screen.findByRole('list', { name: ar.chatAttachedLabel });
    await user.click(screen.getByRole('textbox', { name: 'رسالتك' }));
    await user.keyboard('لخّص{Enter}');
    expect(await screen.findByText(ar.chatAttachGone)).toBeInTheDocument();
    expect(screen.queryByRole('list', { name: ar.chatAttachedLabel })).toBeNull();
  });

  it('keeps the files with the message when sending is refused for another reason', async () => {
    const user = await openChat(failing(bridgeWithFiles(), 'thread.send', 'BUSY'));
    await attachFilesVia(user);
    await screen.findByRole('list', { name: ar.chatAttachedLabel });
    await user.click(screen.getByRole('textbox', { name: 'رسالتك' }));
    await user.keyboard('لخّص{Enter}');
    expect(await screen.findByRole('list', { name: ar.chatAttachedLabel })).toBeInTheDocument();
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
});
