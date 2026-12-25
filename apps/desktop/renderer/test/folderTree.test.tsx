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
      return made === undefined ? mock.invoke(channel, payload) : Promise.resolve({ ok: true, data: made });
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
});
