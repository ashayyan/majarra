import { describe, expect, it } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { App } from '../src/App';
import { ChatView } from '../src/chat/ChatView';
import { createMockBridge, SAMPLE_THREADS } from '../src/mockBridge';
import { ShortcutsSheet } from '../src/keymap/ShortcutsSheet';
import { SHEET } from '../src/keymap/keymap';
import en from '../src/i18n/en.json';
import { chatMenuItem } from './chatMenuPick';

/** P7-F3: the shortcuts sheet and the new shortcuts, wired into the shell. */

// Rail order: newest first (thread.list sorts by updatedAt).
const RAIL = ['Review the Suhail design', 'Launch plan for version one', 'Fix CI on Windows runner'] as const;

function Shell() {
  const [bridge] = useState(() => createMockBridge({ threads: SAMPLE_THREADS }));
  return (
    <App bridge={bridge} />
  );
}

async function renderShell() {
  const user = userEvent.setup();
  render(<Shell />);
  await screen.findByRole('button', { name: new RegExp(`^${RAIL[0]}`) });
  await within(screen.getByRole('navigation')).findByRole('button', { name: /^General, .*: edit$/ });
  return user;
}

const chatTitle = () => screen.getByRole('main').querySelector('.chat-title');
const press = (code: string, init: { key?: string; shiftKey?: boolean } = {}, target?: Element) =>
  fireEvent.keyDown(target ?? document.activeElement ?? document.body, { key: init.key ?? '', code, ctrlKey: true, shiftKey: init.shiftKey ?? false });

describe('P7-F3 shortcuts sheet', () => {
  it('Ctrl+/ opens it, lists every shortcut with its keys, and Esc gives focus back', async () => {
    await renderShell();
    const rail = screen.getByRole('button', { name: new RegExp(`^${RAIL[2]}`) });
    rail.focus();
    press('Slash', { key: '/' });
    const sheet = screen.getByRole('dialog', { name: en.shortcutsTitle });
    expect(within(sheet).getByRole('button', { name: en.memoryClose })).toHaveFocus();
    for (const group of SHEET) {
      const list = within(sheet).getByRole('list', { name: en[group.title] });
      expect(within(list).getAllByRole('listitem')).toHaveLength(group.rows.length);
    }
    const row = within(sheet).getByText(en.cmdFocusComposer).closest('li') as HTMLElement;
    expect(row.querySelector('.keys')).toHaveTextContent('CtrlL');
    expect(within(sheet).getByText(en.shortcutsSafe)).toBeInTheDocument();
    fireEvent.keyDown(within(sheet).getByRole('button', { name: en.memoryClose }), { key: 'Escape', code: 'Escape' });
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(rail).toHaveFocus();
  });

  it('the palette offers it', async () => {
    const user = await renderShell();
    fireEvent.keyDown(document.body, { key: 'k', code: 'KeyK', ctrlKey: true });
    await user.type(within(screen.getByRole('dialog')).getByRole('combobox'), 'shortcuts');
    const option = within(screen.getByRole('listbox')).getByRole('option', { name: new RegExp(en.cmdShortcuts) });
    expect(option).toHaveAttribute('aria-keyshortcuts', 'Control+/');
    await user.keyboard('{Enter}');
    const sheet = screen.getByRole('dialog', { name: en.shortcutsTitle });
    expect(within(sheet).getByText(en.keyOpenChanges)).toBeInTheDocument();
    await user.click(within(sheet).getByRole('button', { name: en.memoryClose }));
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('only the kill switch gets past it; other shortcuts wait until it closes', async () => {
    await renderShell();
    press('Slash', { key: '/' });
    press('KeyK', { key: 'k' });
    press('KeyN', { key: 'n' });
    expect(screen.getAllByRole('dialog')).toHaveLength(1);
    expect(screen.getByRole('dialog', { name: en.shortcutsTitle })).toBeInTheDocument();
  });

  it('its lists are a stop of their own, so the keyboard can scroll them, and Tab stays inside', async () => {
    const user = userEvent.setup();
    render(<ShortcutsSheet onClose={() => undefined} />);
    const lists = within(screen.getByRole('dialog', { name: en.shortcutsTitle })).getByRole('region', { name: en.shortcutsTitle });
    const close = screen.getByRole('button', { name: en.memoryClose });
    expect(lists).toContainElement(screen.getByRole('list', { name: en.slashSheetTitle }));
    expect(close).toHaveFocus();
    await user.tab();
    expect(lists).toHaveFocus();
    // Only Tab, Esc and Ctrl+/ are the sheet's: the page and arrow keys stay the browser's own scroll.
    expect(fireEvent.keyDown(lists, { key: 'PageDown', code: 'PageDown' })).toBe(true);
    expect(fireEvent.keyDown(lists, { key: 'ArrowDown', code: 'ArrowDown' })).toBe(true);
    await user.tab();
    expect(close).toHaveFocus();
    await user.tab({ shift: true });
    expect(lists).toHaveFocus();
  });

  it('renders standalone with every group (no app needed)', () => {
    render(
      <ShortcutsSheet onClose={() => undefined} />,
    );
    // Every key group, and the slash commands (composer audit).
    expect(screen.getAllByRole('list')).toHaveLength(SHEET.length + 1);
    expect(screen.getByRole('list', { name: en.slashSheetTitle })).toHaveTextContent('/help');
  });
});

describe('P7-F3 new shortcuts in the shell', () => {
  it('Ctrl+L puts the cursor in the message box from the rail', async () => {
    await renderShell();
    screen.getByRole('button', { name: new RegExp(`^${RAIL[0]}`) }).focus();
    press('KeyL', { key: 'l' });
    expect(screen.getByRole('textbox', { name: en.chatPromptLabel })).toHaveFocus();
  });

  it('Ctrl+Tab and Ctrl+Shift+Tab walk the rail, wrapping at the ends', async () => {
    await renderShell();
    press('Tab', { key: 'Tab' }, document.body);
    await waitFor(() => expect(chatTitle()).toHaveTextContent(RAIL[0]));
    press('Tab', { key: 'Tab' }, document.body);
    await waitFor(() => expect(chatTitle()).toHaveTextContent(RAIL[1]));
    press('Tab', { key: 'Tab', shiftKey: true }, document.body);
    await waitFor(() => expect(chatTitle()).toHaveTextContent(RAIL[0]));
    press('Tab', { key: 'Tab', shiftKey: true }, document.body);
    await waitFor(() => expect(chatTitle()).toHaveTextContent(RAIL[2]));
    press('Tab', { key: 'Tab' }, document.body);
    await waitFor(() => expect(chatTitle()).toHaveTextContent(RAIL[0]));
  });

  it('Ctrl+Shift+G on a chat with no git copy opens nothing', async () => {
    const user = await renderShell();
    await user.click(screen.getByRole('button', { name: new RegExp(`^${RAIL[0]}`) }));
    await waitFor(() => expect(chatTitle()).toHaveTextContent(RAIL[0]));
    press('KeyG', { key: 'G', shiftKey: true }, document.body);
    expect(screen.queryByRole('heading', { name: en.codeHeading })).toBeNull();
  });

  // Enter in the box is the person's own send (the composer's key, not an app shortcut).
  it('none of the shortcuts sends what is in the box', async () => {
    const user = await renderShell();
    await user.click(screen.getByRole('button', { name: new RegExp(`^${RAIL[0]}`) }));
    await waitFor(() => expect(chatTitle()).toHaveTextContent(RAIL[0]));
    const box = screen.getByRole('textbox', { name: en.chatPromptLabel });
    await user.type(box, 'draft');
    for (const [code, shiftKey] of [['KeyL', false], ['Slash', false], ['KeyG', true], ['KeyK', false]] as const) {
      fireEvent.keyDown(box, { key: '', code, ctrlKey: true, shiftKey });
      if (screen.queryByRole('dialog')) fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape', code: 'Escape' });
    }
    expect(box).toHaveValue('draft');
  });
});

describe('P7-F3 changesRequest on the chat view', () => {
  const THREAD = SAMPLE_THREADS[0]?.id as string;

  it('opens the changes only once the chat has a git copy', async () => {
    const bridge = createMockBridge({ threads: SAMPLE_THREADS });
    const { rerender } = render(<ChatView bridge={bridge} threadId={THREAD} />);
    await screen.findByText(en.chatEmptyTitle);
    rerender(<ChatView bridge={bridge} threadId={THREAD} changesRequest={1} />);
    expect(screen.queryByRole('heading', { name: en.codeHeading })).toBeNull();
    expect(screen.queryByRole('button', { name: en.codeStartPick })).toBeNull();
  });

  it('with a copy, the request opens the panel', async () => {
    const bridge = createMockBridge({ threads: SAMPLE_THREADS });
    await bridge.invoke('worktree.create', { threadId: THREAD });
    const { rerender } = render(<ChatView bridge={bridge} threadId={THREAD} />);
    const user = userEvent.setup();
    expect(await chatMenuItem(user, en.chatMore, en.codeOpen)).toHaveAttribute('aria-checked', 'false');
    await user.keyboard('{Escape}');
    rerender(<ChatView bridge={bridge} threadId={THREAD} changesRequest={1} />);
    expect(await screen.findByRole('heading', { name: en.codeHeading })).toBeInTheDocument();
  });
});
