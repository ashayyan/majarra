import { describe, expect, it } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ReactElement } from 'react';
import { ChatView } from '../src/chat/ChatView';
import type { MajarraBridge, ThreadSummary } from '../src/bridge';
import { I18nProvider, type Locale } from '../src/i18n';
import { createMockBridge, SAMPLE_THREADS } from '../src/mockBridge';
import { dropEntries, DROP_FOLDER_FILE_MAX } from '../src/chat/attachments';
import ar from '../src/i18n/ar.json';
import en from '../src/i18n/en.json';

const THREAD = SAMPLE_THREADS[0] as ThreadSummary;
const COPY = { ar, en } as const;
const THUMB = 'data:image/png;base64,iVBORw0KGgo=';
const FOLDER_ID = '33333333-3333-4333-8333-333333333333';

function recording(bridge: MajarraBridge) {
  const calls: { channel: string; payload: unknown }[] = [];
  const invoke = (async (channel: string, payload: unknown) => {
    calls.push({ channel, payload });
    return bridge.invoke(channel as never, payload as never);
  }) as MajarraBridge['invoke'];
  return { bridge: { ...bridge, invoke } as MajarraBridge, calls };
}

function setup(locale: Locale, options: Parameters<typeof createMockBridge>[0] = {}) {
  const mock = createMockBridge({ threads: SAMPLE_THREADS, reply: 'manual', ...options });
  const { bridge, calls } = recording(mock);
  const ui: ReactElement = (
    <I18nProvider locale={locale}>
      <ChatView bridge={bridge} threadId={THREAD.id} />
    </I18nProvider>
  );
  render(ui);
  return { bridge, mock, calls, user: userEvent.setup() };
}

describe.each(['ar', 'en'] as const)('attach more than files (%s, composer audit)', (locale) => {
  const c = COPY[locale];

  async function choose(user: ReturnType<typeof userEvent.setup>, item: string) {
    await screen.findByRole('textbox', { name: c.chatPromptLabel });
    await user.click(screen.getByRole('button', { name: c.chatPlusMenu }));
    await user.click(await screen.findByRole('menuitem', { name: item }));
  }

  it('one "+" menu in sections: attach, where to work, skills, apps, then mode and model (composer, 2026-12-19)', async () => {
    const { user } = setup(locale);
    await screen.findByRole('textbox', { name: c.chatPromptLabel });
    const plus = screen.getByRole('button', { name: c.chatPlusMenu });
    expect(plus).toHaveTextContent('+');
    await user.click(plus);
    const attach = screen.getByRole('group', { name: c.composerSecAttach });
    expect(within(attach).getAllByRole('menuitem').map((m) => m.querySelector('.plus-item-label')?.textContent)).toEqual([
      c.chatAttachFiles,
      c.composerImages,
      c.chatAttachFolder,
      c.chatAttachLink,
    ]);
    const work = screen.getByRole('group', { name: c.composerSecWork });
    expect(within(work).getByRole('menuitem', { name: c.composerRepoLocal })).toBeInTheDocument();
    expect(within(work).getByRole('menuitem', { name: c.composerRepoGithub })).toBeInTheDocument();
    expect(within(work).getByRole('menuitem', { name: c.composerOpenFile })).toBeInTheDocument();
    expect(within(screen.getByRole('group', { name: c.composerSecSkills })).getByRole('menuitem', { name: c.chatSkills })).toBeInTheDocument();
    expect(within(screen.getByRole('group', { name: c.composerSecApps })).getByText(c.composerAppsNone)).toBeInTheDocument();
    expect(screen.getByRole('menuitemcheckbox', { name: c.chatPicksMenu })).toBeInTheDocument();
    // Every entry has its own icon, hidden from assistive tech.
    for (const item of screen.getAllByRole('menuitem')) expect(item.querySelector('svg[aria-hidden="true"]')).not.toBeNull();
    expect(screen.queryByRole('button', { name: c.chatAttachMenu })).toBeNull();
    expect(screen.queryByRole('button', { name: c.chatSkills })).toBeNull();
  });

  it('a folder comes from main’s dialog and says it is a folder', async () => {
    const { user, calls, mock } = setup(locale, { attachFolder: { files: [{ id: FOLDER_ID, name: 'site', kind: 'folder' }], refused: [] } });
    await choose(user, c.chatAttachFolder);
    expect(calls.find((x) => x.channel === 'attach.pick')?.payload).toEqual({ folder: true });
    const list = await screen.findByRole('list', { name: c.chatAttachedLabel });
    expect(within(list).getByRole('listitem')).toHaveTextContent(`site${c.chatAttachKindFolder}`);
    await user.click(screen.getByRole('textbox', { name: c.chatPromptLabel }));
    await user.keyboard('x{Enter}');
    await waitFor(() => expect(mock.sent.at(-1)).toEqual({ threadId: THREAD.id, text: 'x', attachments: [FOLDER_ID] }));
  });

  it('a link is read by main: a page or a GitHub repository joins the box, the field closes', async () => {
    const { user, calls } = setup(locale);
    await choose(user, c.chatAttachLink);
    const field = await screen.findByRole('textbox', { name: c.chatAttachLinkLabel });
    await waitFor(() => expect(field).toHaveFocus());
    await user.type(field, 'https://github.com/a/tool{Enter}');
    const list = await screen.findByRole('list', { name: c.chatAttachedLabel });
    expect(within(list).getByRole('listitem')).toHaveTextContent(`github.com/a/tool${c.chatAttachKindRepo}`);
    expect(calls.find((x) => x.channel === 'attach.url')?.payload).toEqual({ url: 'https://github.com/a/tool' });
    expect(screen.queryByRole('textbox', { name: c.chatAttachLinkLabel })).toBeNull();
    expect(screen.getByRole('textbox', { name: c.chatPromptLabel })).toHaveFocus();
  });

  it('an address that is not public https is refused with a clear line, and the field stays', async () => {
    const { user } = setup(locale);
    await choose(user, c.chatAttachLink);
    const field = await screen.findByRole('textbox', { name: c.chatAttachLinkLabel });
    await user.type(field, 'http://intranet/x');
    await user.click(screen.getByRole('button', { name: c.chatAttachLinkAdd }));
    expect(await screen.findByText(c.chatAttachNotPublic.replace('{names}', '\u2068http://intranet/x\u2069'))).toBeInTheDocument();
    expect(field).toBeInTheDocument();
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('textbox', { name: c.chatAttachLinkLabel })).toBeNull();
  });

  it('files dropped on the composer are read in the page and sent to main as bytes; an image shows its thumbnail', async () => {
    const { calls } = setup(locale, {
      attachDrop: (entries) => ({
        files: entries.map((e, i) => ({ id: `4444444${i}-4444-4444-8444-444444444444`, name: e.path, ...(e.path.endsWith('.png') && { kind: 'image', thumb: THUMB }) })),
        refused: [],
      }),
    });
    const box = await screen.findByRole('textbox', { name: c.chatPromptLabel });
    const form = box.closest('form') as HTMLFormElement;
    const note = new File(['hello'], 'note.txt', { type: 'text/plain' });
    const image = new File([new Uint8Array([0x89, 0x50, 0x4e, 0x47])], 'shot.png', { type: 'image/png' });
    fireEvent.dragOver(form, { dataTransfer: { types: ['Files'], files: [note, image], dropEffect: 'none' } });
    expect(screen.getByText(c.chatAttachDropHint)).toBeInTheDocument();
    fireEvent.drop(form, { dataTransfer: { types: ['Files'], files: [note, image] } });
    const list = await screen.findByRole('list', { name: c.chatAttachedLabel });
    const items = within(list).getAllByRole('listitem');
    expect(items.map((i) => i.textContent)).toEqual(['note.txtTXT×', `shot.png${c.chatAttachKindImage}×`]);
    expect(items[1]?.querySelector('img')).toHaveAttribute('src', THUMB);
    const sent = calls.find((x) => x.channel === 'attach.drop')?.payload as { entries: { path: string; size: number; bytes?: Uint8Array }[] };
    expect(sent.entries.map((e) => [e.path, e.size, e.bytes?.byteLength])).toEqual([
      ['note.txt', 5, 5],
      ['shot.png', 4, 4],
    ]);
    expect(screen.queryByText(c.chatAttachDropHint)).toBeNull();
  });

  it('a pasted image is attached; pasted text stays text', async () => {
    const { calls } = setup(locale);
    const box = await screen.findByRole('textbox', { name: c.chatPromptLabel });
    const image = new File([new Uint8Array([0x89, 0x50, 0x4e, 0x47])], 'image.png', { type: 'image/png' });
    fireEvent.paste(box, { clipboardData: { files: [image], getData: () => '' } });
    const list = await screen.findByRole('list', { name: c.chatAttachedLabel });
    expect(within(list).getByRole('listitem')).toHaveTextContent(`image.png${c.chatAttachKindImage}`);
    expect(calls.filter((x) => x.channel === 'attach.drop')).toHaveLength(1);
    fireEvent.paste(box, { clipboardData: { files: [], getData: () => 'hi' } });
    expect(calls.filter((x) => x.channel === 'attach.drop')).toHaveLength(1);
  });
});

describe('dropEntries (composer audit)', () => {
  it('walks a dropped folder: names every file, reads text-sized ones, keeps .git as a mark, skips node_modules', async () => {
    type Node = { name: string; isFile: boolean; isDirectory: boolean; file?: (ok: (f: File) => void) => void; createReader?: () => { readEntries: (ok: (l: Node[]) => void) => void } };
    const file = (name: string, size: number): Node => ({ name, isFile: true, isDirectory: false, file: (ok) => ok(new File([new Uint8Array(size)], name)) });
    const dir = (name: string, children: Node[]): Node => {
      let given = false;
      return {
        name,
        isFile: false,
        isDirectory: true,
        createReader: () => ({
          readEntries: (ok) => {
            ok(given ? [] : children);
            given = true;
          },
        }),
      };
    };
    const root = dir('proj', [file('a.md', 3), file('big.bin', DROP_FOLDER_FILE_MAX + 1), dir('.git', [file('HEAD', 1)]), dir('node_modules', [file('x.js', 1)]), dir('src', [file('b.ts', 2)])]);
    const entries = await dropEntries({ files: [] as unknown as FileList, items: [{ webkitGetAsEntry: () => root }] as unknown as DataTransferItemList });
    expect(entries.map((e) => [e.path, e.size, e.bytes?.byteLength ?? null])).toEqual([
      ['proj/.git', 0, null],
      ['proj/a.md', 3, 3],
      ['proj/big.bin', DROP_FOLDER_FILE_MAX + 1, null],
      ['proj/src/b.ts', 2, 2],
    ]);
  });
});

