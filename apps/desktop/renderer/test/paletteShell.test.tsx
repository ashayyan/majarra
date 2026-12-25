import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { App } from '../src/App';
import { createMockBridge, SAMPLE_THREADS } from '../src/mockBridge';
import en from '../src/i18n/en.json';

// Rail order: newest first (thread.list sorts by updatedAt).
const RAIL = ['Review the Suhail design', 'Launch plan for version one', 'Fix CI on Windows runner'] as const;

function Shell(props: {
  onStopAll?: () => void;
  onCancelRun?: (threadId: string | null) => void;
  bridge?: boolean;
}) {
  const [bridge] = useState(() => (props.bridge === false ? null : createMockBridge({ threads: SAMPLE_THREADS })));
  return (
    <App
        bridge={bridge}
        {...(props.onStopAll ? { onStopAll: props.onStopAll } : {})}
        {...(props.onCancelRun ? { onCancelRun: props.onCancelRun } : {})}
      />
  );
}

async function renderShell(props: Parameters<typeof Shell>[0] = {}) {
  const user = userEvent.setup();
  render(<Shell {...props} />);
  if (props.bridge !== false) {
    await screen.findByRole('button', { name: new RegExp(`^${RAIL[0]}`) });
    // P2-F2: the rail's bots come from bot.list; the palette offers them once they are there.
    await within(screen.getByRole('navigation')).findByRole('button', { name: /^General, .*: edit$/ });
  }
  return user;
}

/** The chat's name in the title bar, or Home's own heading. */
const chatTitle = () => screen.getByRole('main').querySelector('.chat-title, .chat-home-title');
const ctrlK = () =>
  fireEvent.keyDown(document.activeElement ?? document.body, { key: 'k', code: 'KeyK', ctrlKey: true });

describe('UX-5 search button', () => {
  it('is enabled, opens the palette, names its shortcut, and gets focus back on close', async () => {
    const user = await renderShell();
    const button = screen.getByRole('button', { name: en.railSearch });
    expect(button).not.toHaveAttribute('aria-disabled');
    expect(button).toHaveAttribute('aria-keyshortcuts', 'Control+K');
    expect(button).toHaveAttribute('aria-haspopup', 'dialog');
    await user.click(button);
    expect(screen.getByRole('dialog', { name: 'Commands' })).toBeInTheDocument();
    expect(button).toHaveAttribute('aria-expanded', 'true');
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(button).toHaveFocus();
  });
});

describe('UX-5 keymap wired into the shell', () => {
  it('Ctrl+K opens the palette from anywhere, even from the composer', async () => {
    await renderShell();
    const box = screen.getByRole('textbox', { name: 'Your message' });
    box.focus();
    ctrlK();
    expect(screen.getByRole('dialog')).toBeInTheDocument();
    expect(within(screen.getByRole('dialog')).getByRole('combobox')).toHaveFocus();
  });

  it('Ctrl+2 opens the second thread in the rail and puts the cursor in the composer', async () => {
    await renderShell();
    fireEvent.keyDown(document.body, { key: '2', code: 'Digit2', ctrlKey: true });
    await waitFor(() => expect(chatTitle()).toHaveTextContent(RAIL[1]));
    // Its plan waits, so it is marked where it needs the person.
    expect(within(screen.getByRole('list', { name: en.sideNeedsYou })).getByRole('button', { name: new RegExp(`^${RAIL[1]}`) })).toHaveAttribute('aria-current', 'true');
    await waitFor(() => expect(screen.getByRole('textbox', { name: 'Your message' })).toHaveFocus());
  });

  it('Ctrl+9 past the end of the list does nothing', async () => {
    await renderShell();
    fireEvent.keyDown(document.body, { key: '9', code: 'Digit9', ctrlKey: true });
    // P2-F1: no thread open is the galaxy home.
    expect(chatTitle()).toHaveTextContent(en.galaxyHomeTitle);
  });

  it('Ctrl+N starts a new chat', async () => {
    const user = await renderShell();
    await user.click(screen.getByRole('button', { name: new RegExp(`^${RAIL[2]}`) }));
    await waitFor(() => expect(chatTitle()).toHaveTextContent(RAIL[2]));
    fireEvent.keyDown(document.body, { key: 'n', code: 'KeyN', ctrlKey: true });
    await waitFor(() => expect(chatTitle()).toHaveTextContent(en.galaxyHomeTitle));
  });

  it('Ctrl+Shift+. stops all bots, also while the palette is open', async () => {
    const onStopAll = vi.fn();
    await renderShell({ onStopAll });
    fireEvent.keyDown(document.body, { key: '>', code: 'Period', ctrlKey: true, shiftKey: true });
    expect(onStopAll).toHaveBeenCalledTimes(1);
    ctrlK();
    fireEvent.keyDown(within(screen.getByRole('dialog')).getByRole('combobox'), { key: '>', code: 'Period', ctrlKey: true, shiftKey: true });
    expect(onStopAll).toHaveBeenCalledTimes(2);
  });

  it('Esc in the composer cancels the running turn of the open thread', async () => {
    const onCancelRun = vi.fn();
    const user = await renderShell({ onCancelRun });
    await user.click(screen.getByRole('button', { name: new RegExp(`^${RAIL[0]}`) }));
    await waitFor(() => expect(chatTitle()).toHaveTextContent(RAIL[0]));
    const box = screen.getByRole('textbox', { name: 'Your message' });
    box.focus();
    await user.keyboard('{Escape}');
    expect(onCancelRun).toHaveBeenCalledTimes(1);
    expect(onCancelRun).toHaveBeenCalledWith(SAMPLE_THREADS[2]?.id);
  });

  it('Esc outside the thread, or closing the palette, does not cancel', async () => {
    const onCancelRun = vi.fn();
    const user = await renderShell({ onCancelRun });
    screen.getByRole('button', { name: en.settingsTitle }).focus();
    await user.keyboard('{Escape}');
    screen.getByRole('textbox', { name: 'Your message' }).focus();
    ctrlK();
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.getByRole('textbox', { name: 'Your message' })).toHaveFocus();
    expect(onCancelRun).not.toHaveBeenCalled();
  });

  it('typing plain keys in the composer is never taken over', async () => {
    const onCancelRun = vi.fn();
    const user = await renderShell({ onCancelRun });
    const box = screen.getByRole('textbox', { name: 'Your message' });
    await user.type(box, 'k1.n');
    expect(box).toHaveValue('k1.n');
    expect(screen.queryByRole('dialog')).toBeNull();
  });
});

describe('UX-5 palette commands in the shell', () => {
  async function run(user: ReturnType<typeof userEvent.setup>, query: string) {
    ctrlK();
    await user.type(within(screen.getByRole('dialog')).getByRole('combobox'), query);
    await user.keyboard('{Enter}');
  }

  it('lists the commands with shortcuts, recent threads in rail order', async () => {
    await renderShell();
    ctrlK();
    const labels = (group: string) =>
      within(screen.getByRole('group', { name: group }))
        .getAllByRole('option')
        .map((o) => o.querySelector('.palette-label')?.textContent);
    expect(labels('New')).toEqual(['New chat', 'New pipeline', en.boardNew, 'New bot', 'New room', 'New routine']);
    expect(labels('Go to')).toEqual([
      'Go to the message box',
      en.cmdGalaxy,
      'Memory: what Majarra remembers',
      en.cmdRoutines,
      'Open usage',
      'Open the logbook',
      'Open connected apps',
      'Open settings',
      en.teamTitle,
      en.boardTitle,
      en.libraryTitle,
      'Open skills',
      'Meetings',
      'Trophies and season',
    ]);
    // The parts of Settings are many: they come up once something is typed.
    expect(screen.queryByRole('group', { name: en.settingsTitle })).toBeNull();
    const actions = within(screen.getByRole('group', { name: 'Actions' })).getAllByRole('option');
    expect(actions.map((o) => o.querySelector('.palette-label')?.textContent)).toEqual([
      'Keyboard shortcuts',
      'Show the welcome again',
      en.godOpen,
      en.stopAll,
    ]);
    const threads = within(screen.getByRole('group', { name: en.threadsNav })).getAllByRole('option');
    expect(threads.map((o) => o.querySelector('bdi')?.textContent)).toEqual(RAIL);
    expect(threads.map((o) => o.getAttribute('aria-keyshortcuts'))).toEqual(['Control+1', 'Control+2', 'Control+3']);
  });

  it('shows each bot as itself beside its new chat, and that comes before editing it', async () => {
    await renderShell();
    ctrlK();
    const rows = await waitFor(() => {
      const bots = within(screen.getByRole('group', { name: en.botsNav })).getAllByRole('option');
      expect(bots.length).toBeGreaterThan(1);
      return bots;
    });
    expect(rows[0]).toHaveTextContent(en.botChatWith.replace('{name}', 'General'));
    expect(rows[0]?.querySelector('.planet')).not.toBeNull();
    expect(rows[1]).toHaveTextContent(en.cmdEditBot.replace('{name}', 'General'));
    expect(rows[1]?.querySelector('.planet')).toBeNull();
  });

  it('a bot found by its name offers the chat first, then the edit', async () => {
    const user = await renderShell();
    ctrlK();
    const combo = within(screen.getByRole('dialog')).getByRole('combobox');
    await waitFor(() => expect(screen.getByRole('group', { name: en.botsNav })).toBeInTheDocument());
    await user.type(combo, 'research');
    const [first, second] = screen.getAllByRole('option');
    expect(first).toHaveTextContent(en.botChatWith.replace('{name}', 'Researcher'));
    expect(second).toHaveTextContent(en.cmdEditBot.replace('{name}', 'Researcher'));
  });

  it('jumps to a thread found by a query', async () => {
    const user = await renderShell();
    await run(user, 'plan version one');
    await waitFor(() => expect(chatTitle()).toHaveTextContent(RAIL[1]));
  });

  it('finds a part of Settings by its name, and opens Settings on it', async () => {
    const user = await renderShell();
    await run(user, 'archived');
    expect(await screen.findByRole('heading', { name: en.chatArchivedTitle })).toBeInTheDocument();
    await run(user, 'full access');
    expect(await screen.findByRole('heading', { name: en.yesRulesTitle })).toBeInTheDocument();
  });

  it('puts what was said in a chat before a row that only shares its letters', async () => {
    const bridge = createMockBridge({ threads: SAMPLE_THREADS, messages: { [SAMPLE_THREADS[0]?.id ?? '']: [{ role: 'user', text: 'nero wrote it' }] } });
    render(<App bridge={bridge} />);
    const user = userEvent.setup();
    ctrlK();
    const combo = within(screen.getByRole('dialog')).getByRole('combobox');
    await user.type(combo, 'nr');
    expect(screen.getAllByRole('option')[0]).toHaveTextContent(en.cmdNewRoom);
    await user.clear(combo);
    await user.type(combo, 'nero');
    await screen.findByRole('group', { name: en.chatFound });
    expect(screen.queryByRole('group', { name: en.paletteCreate })).toBeNull();
  });

  it('gives focus back to where it was', async () => {
    const user = await renderShell();
    const button = screen.getByRole('button', { name: en.railSearch });
    await user.click(button);
    await user.keyboard('{Escape}');
    expect(button).toHaveFocus();
  });

  it('focuses the composer', async () => {
    const user = await renderShell();
    await run(user, 'message box');
    expect(screen.getByRole('textbox', { name: 'Your message' })).toHaveFocus();
  });

  it('stops all bots, with no confirmation step', async () => {
    const onStopAll = vi.fn();
    const user = await renderShell({ onStopAll });
    await run(user, 'stop');
    expect(onStopAll).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('without the app bridge, offers only what works: shortcuts and stop all', async () => {
    await renderShell({ bridge: false });
    ctrlK();
    expect(within(screen.getByRole('listbox')).getAllByRole('option').map((o) => o.querySelector('.palette-label')?.textContent)).toEqual([
      'Keyboard shortcuts',
      en.stopAll,
    ]);
    fireEvent.keyDown(within(screen.getByRole('dialog')).getByRole('combobox'), { key: 'Escape', code: 'Escape' });
    fireEvent.keyDown(document.body, { key: 'n', code: 'KeyN', ctrlKey: true });
    expect(screen.queryByRole('dialog')).toBeNull();
  });
});
