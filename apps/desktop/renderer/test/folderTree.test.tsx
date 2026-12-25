import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { MajarraBridge } from '../src/bridge';
import { fillTemplate } from '../src/galaxy/model';
import en from '../src/i18n/en.json';
import { FolderTree } from '../src/library/FolderTree';
import { createMockBridge } from '../src/mockBridge';

// The folders as a tree: one stop for the keyboard, and main judges every path.

function setup(answer?: (channel: string, payload: Record<string, unknown>) => unknown) {
  const mock = createMockBridge();
  const calls: { channel: string; payload: Record<string, unknown> }[] = [];
  const bridge = {
    ...mock,
    invoke: ((channel: never, payload: never) => {
      calls.push({ channel, payload });
      const made = answer?.(channel, payload);
      return made === undefined ? mock.invoke(channel, payload) : Promise.resolve(made).then((data) => ({ ok: true, data }));
    }) as MajarraBridge['invoke'],
  } as MajarraBridge;
  const onOpen = vi.fn();
  render(<FolderTree bridge={bridge} threadId={null} canAdd onOpen={onOpen} />);
  return { mock, onOpen, user: userEvent.setup(), sent: (channel: string) => calls.filter((c) => c.channel === channel).map((c) => c.payload) };
}
const node = (name: string) => screen.getByRole('treeitem', { name: new RegExp(`^${name}`) });
const names = () => screen.getAllByRole('treeitem').map((n) => n.querySelector('bdi')?.textContent);

describe('the folder tree', () => {
  afterEach(() => void vi.unstubAllGlobals());

  it('shows what is in the first folder, and is walked by arrows', async () => {
    const { user, onOpen, sent } = setup();
    await screen.findByRole('treeitem', { name: /^Budget\.xlsx/ });
    expect(names()).toEqual(['Workspace', 'site', 'Budget.xlsx', 'backup.zip']);
    expect(node('Workspace')).toHaveAttribute('aria-expanded', 'true');
    expect(node('site')).toHaveAttribute('aria-level', '2');
    expect(node('Budget.xlsx')).not.toHaveAttribute('aria-expanded');
    // One stop: the others are reached with the arrows.
    expect(screen.getAllByRole('treeitem').filter((n) => n.tabIndex === 0)).toEqual([node('Workspace')]);
    act(() => node('Workspace').focus());
    await user.keyboard('{ArrowRight}');
    expect(node('site')).toHaveFocus();
    await user.keyboard('{ArrowRight}');
    expect(node('site')).toHaveAttribute('aria-expanded', 'true');
    expect(sent('folder.list')).toEqual([{ root: 'work', path: '' }, { root: 'work', path: 'site' }]);
    expect(await screen.findByText(en.folderEmpty)).toBeInTheDocument();
    await user.keyboard('{ArrowLeft}');
    expect(node('site')).toHaveAttribute('aria-expanded', 'false');
    await user.keyboard('{ArrowDown}{Enter}');
    expect(onOpen).toHaveBeenCalledWith({ root: 'work', path: 'Budget.xlsx' });
    await user.keyboard('{End}');
    expect(node('backup.zip')).toHaveFocus();
    await user.keyboard('{ArrowLeft}');
    expect(node('Workspace')).toHaveFocus();
    await user.keyboard('bu');
    expect(node('Budget.xlsx')).toHaveFocus();
  });

  it('shows a file nothing here can open where it is', async () => {
    const { user, onOpen, sent } = setup();
    await user.click(await screen.findByRole('treeitem', { name: /^backup\.zip/ }));
    expect(onOpen).not.toHaveBeenCalled();
    expect(sent('folder.act')).toEqual([{ root: 'work', path: 'backup.zip', action: 'reveal' }]);
    expect(await screen.findByText(fillTemplate(en.libraryRevealed, { name: 'backup.zip' }))).toBeInTheDocument();
  });

  it('renames in place, and says why a name is refused', async () => {
    const { user } = setup();
    await user.click(await screen.findByRole('treeitem', { name: /^backup\.zip/ }));
    await user.keyboard('{F2}');
    const field = () => screen.getByRole('textbox', { name: fillTemplate(en.folderNewName, { name: 'backup.zip' }) });
    await user.keyboard('budget.xlsx');
    await user.clear(field());
    await user.type(field(), 'Budget.xlsx{Enter}');
    expect(await screen.findByText(en.folderTaken)).toBeInTheDocument();
    await waitFor(() => expect(node('backup.zip')).toHaveFocus());
    await user.keyboard('{F2}');
    await user.clear(field());
    await user.type(field(), 'old.zip{Enter}');
    expect(await screen.findByRole('treeitem', { name: /^old\.zip/ })).toBeInTheDocument();
  });

  it('has the focus on the new name after a rename, however slow the drawing is', async () => {
    // A frame that comes before React has drawn what the answer changed.
    vi.stubGlobal('requestAnimationFrame', (draw: FrameRequestCallback) => (draw(0), 0));
    const { user } = setup();
    await user.click(await screen.findByRole('treeitem', { name: /^backup\.zip/ }));
    await user.keyboard('{F2}');
    const field = screen.getByRole('textbox', { name: fillTemplate(en.folderNewName, { name: 'backup.zip' }) });
    await user.clear(field);
    await user.type(field, 'old.zip{Enter}');
    await waitFor(() => expect(node('old.zip')).toHaveFocus());
  });

  it('asks before the Recycle Bin, from the key or the menu', async () => {
    const { user, sent } = setup();
    await user.click(await screen.findByRole('treeitem', { name: /^backup\.zip/ }));
    await user.keyboard('{Delete}');
    await user.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: en.libraryNo }));
    expect(node('backup.zip')).toHaveFocus();
    await user.keyboard('{Shift>}{F10}{/Shift}');
    await user.click(screen.getByRole('menuitem', { name: en.libraryTrash }));
    expect(sent('folder.act').some((p) => p.action === 'trash')).toBe(false);
    await user.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: en.libraryTrash }));
    await waitFor(() => expect(names()).toEqual(['Workspace', 'site', 'Budget.xlsx']));
  });

  it('adds a folder, and takes it off the list again', async () => {
    const { user } = setup();
    await user.click(await screen.findByRole('button', { name: en.folderAdd }));
    expect(await screen.findByRole('treeitem', { name: /^Invoices\.csv/ })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: fillTemplate(en.libraryMore, { name: 'Shop papers' }) }));
    await user.click(screen.getByRole('menuitem', { name: en.folderTakeOff }));
    await waitFor(() => expect(screen.queryByRole('treeitem', { name: /^Shop papers/ })).toBeNull());
    expect(screen.getByText(fillTemplate(en.folderTakenOff, { name: 'Shop papers' }))).toBeInTheDocument();
  });

  it('says what is wrong with a folder in its place', async () => {
    setup((channel) => (channel === 'folder.list' ? { ok: false, problem: 'gone' } : undefined));
    expect(await screen.findByRole('alert')).toHaveTextContent(fillTemplate(en.folderGone, { name: 'Workspace' }));
  });

  describe('a file that comes in from outside the app', () => {
    const file = (name: string) => ({ name, folder: false, bytes: 9 as number | null, at: '2026-12-24T10:00:00.000Z', opens: true });
    const folder = (name: string) => ({ ...file(name), folder: true, bytes: null });
    /** Main's answers, as the folders on the disk are at that moment. */
    const onDisk = (disk: Record<string, ReturnType<typeof file>[]>) =>
      setup((channel, { path }) => (channel === 'folder.list' ? (disk[String(path)] ? { ok: true, entries: [...(disk[String(path)] ?? [])], more: false } : { ok: false, problem: 'gone' }) : undefined));

    it('is there when the person comes back to the window, in every folder that is open', async () => {
      const disk: Record<string, ReturnType<typeof file>[]> = { '': [folder('site'), folder('shut')], site: [], shut: [] };
      const { user, sent } = onDisk(disk);
      await user.click(await screen.findByRole('treeitem', { name: /^site/ }));
      expect(await screen.findByText(en.folderEmpty)).toBeInTheDocument();
      disk.site = [file('bakery.xlsx')];
      disk[''] = [...(disk[''] ?? []), file('new.csv')];
      act(() => void window.dispatchEvent(new Event('focus')));
      expect(await screen.findByRole('treeitem', { name: /^bakery\.xlsx/ })).toBeInTheDocument();
      expect(screen.getByRole('treeitem', { name: /^new\.csv/ })).toBeInTheDocument();
      expect(screen.queryByText(en.folderEmpty)).toBeNull();
      expect(node('site')).toHaveFocus();
      expect(sent('folder.list').some((p) => p.path === 'shut')).toBe(false);
    });

    it('is there after a moment while the window stays in front, and a hidden window asks nothing', async () => {
      vi.useFakeTimers({ shouldAdvanceTime: true });
      try {
        const disk: Record<string, ReturnType<typeof file>[]> = { '': [] };
        const { sent } = onDisk(disk);
        expect(await screen.findByText(en.folderEmpty)).toBeInTheDocument();
        disk[''] = [file('bakery.xlsx')];
        await act(async () => void (await vi.advanceTimersByTimeAsync(5_000)));
        expect(node('bakery.xlsx')).toBeInTheDocument();
        const hidden = vi.spyOn(document, 'hidden', 'get').mockReturnValue(true);
        const asked = sent('folder.list').length;
        await act(async () => void (await vi.advanceTimersByTimeAsync(20_000)));
        expect(sent('folder.list')).toHaveLength(asked);
        hidden.mockRestore();
      } finally {
        vi.useRealTimers();
      }
    });

    it('is not taken away again by an older answer that comes late', async () => {
      const late: ((data: unknown) => void)[] = [];
      let slow = false;
      let entries = [file('old.csv')];
      setup((channel) => (channel !== 'folder.list' ? undefined : slow ? new Promise((done) => late.push(done)) : { ok: true, entries, more: false }));
      await screen.findByRole('treeitem', { name: /^old\.csv/ });
      slow = true;
      act(() => void window.dispatchEvent(new Event('focus')));
      await waitFor(() => expect(late).toHaveLength(1));
      slow = false;
      entries = [file('new.csv')];
      act(() => void window.dispatchEvent(new Event('focus')));
      expect(await screen.findByRole('treeitem', { name: /^new\.csv/ })).toBeInTheDocument();
      await act(async () => late[0]?.({ ok: true, entries: [file('old.csv')], more: false }));
      expect(names()).toEqual(['Workspace', 'new.csv']);
    });
  });
});
