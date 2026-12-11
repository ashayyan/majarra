import { describe, expect, it, vi } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { CommandPalette, type PaletteCommand } from '../src/palette/CommandPalette';
import { I18nProvider, type Locale } from '../src/i18n';
import { SHORTCUTS, threadShortcut } from '../src/keymap/keymap';

function makeCommands(run = vi.fn()): PaletteCommand[] {
  return [
    {
      id: 'new',
      group: 'actions',
      icon: 'new',
      label: 'New chat',
      alt: ['محادثة جديدة'],
      shortcut: SHORTCUTS.newChat,
      run: () => run('new'),
    },
    {
      id: 'stop',
      group: 'actions',
      icon: 'stop',
      tone: 'ember',
      label: 'Stop all bots',
      alt: ['أوقف كل البوتات'],
      shortcut: SHORTCUTS.stopAll,
      run: () => run('stop'),
    },
    {
      id: 't1',
      group: 'threads',
      icon: 'thread',
      label: 'مراجعة تصميم Suhail',
      alt: [],
      shortcut: threadShortcut(0),
      run: () => run('t1'),
    },
    {
      id: 't2',
      group: 'threads',
      icon: 'thread',
      label: 'Fix CI on Windows runner',
      alt: [],
      shortcut: threadShortcut(1),
      run: () => run('t2'),
    },
  ];
}

/** An opener button and the palette, the way the shell mounts it: only while open. */
function Harness({ commands, locale = 'en' }: { commands: PaletteCommand[]; locale?: Locale }) {
  const [open, setOpen] = useState(false);
  return (
    <I18nProvider locale={locale}>
      <button type="button" onClick={() => setOpen(true)}>
        opener
      </button>
      {open && <CommandPalette commands={commands} onClose={() => setOpen(false)} />}
    </I18nProvider>
  );
}

async function openPalette(commands = makeCommands(), locale: Locale = 'en') {
  const user = userEvent.setup();
  render(<Harness commands={commands} locale={locale} />);
  const opener = screen.getByRole('button', { name: 'opener' });
  await user.click(opener);
  return { user, opener };
}

const combo = () => screen.getByRole('combobox');
const activeOption = () => {
  const id = combo().getAttribute('aria-activedescendant');
  return id ? document.getElementById(id) : null;
};

describe('command palette: dialog and combobox roles', () => {
  it('is a labelled modal dialog with the combobox focused', async () => {
    await openPalette();
    const dialog = screen.getByRole('dialog', { name: 'Commands' });
    expect(dialog).toHaveAttribute('aria-modal', 'true');
    expect(combo()).toHaveFocus();
    expect(within(dialog).getByRole('combobox')).toBe(combo());
  });

  it('wires combobox to listbox: expanded, controls, list autocomplete, an active option', async () => {
    await openPalette();
    const listbox = screen.getByRole('listbox');
    expect(combo()).toHaveAttribute('aria-expanded', 'true');
    expect(combo()).toHaveAttribute('aria-controls', listbox.id);
    expect(combo()).toHaveAttribute('aria-autocomplete', 'list');
    expect(combo()).toHaveAccessibleName('Commands');
    expect(activeOption()).toHaveTextContent('New chat');
    expect(activeOption()).toHaveAttribute('aria-selected', 'true');
  });

  it('groups actions and conversations, each group named', async () => {
    await openPalette();
    const listbox = screen.getByRole('listbox');
    const actions = within(listbox).getByRole('group', { name: 'Actions' });
    const threads = within(listbox).getByRole('group', { name: 'Conversations' });
    expect(within(actions).getAllByRole('option')).toHaveLength(2);
    expect(within(threads).getAllByRole('option')).toHaveLength(2);
  });

  it('shows each shortcut in Latin key caps and names it for assistive tech', async () => {
    await openPalette();
    const stop = screen.getByRole('option', { name: /Stop all bots/ });
    expect(stop).toHaveAttribute('aria-keyshortcuts', 'Control+Shift+Period');
    const caps = Array.from(stop.querySelectorAll('kbd')).map((k) => k.textContent);
    expect(caps).toEqual(['Ctrl', 'Shift', '.']);
    expect(stop.querySelector('.keys')).toHaveAttribute('dir', 'ltr');
    expect(screen.getByRole('option', { name: /Fix CI/ })).toHaveAttribute('aria-keyshortcuts', 'Control+2');
  });

  it('marks the kill switch in ember', async () => {
    await openPalette();
    expect(screen.getByRole('option', { name: /Stop all bots/ })).toHaveAttribute('data-tone', 'ember');
  });

  it('lets thread titles keep their own direction', async () => {
    await openPalette();
    const t1 = screen.getByRole('option', { name: /مراجعة تصميم/ });
    expect(t1.querySelector('bdi')).toHaveTextContent('مراجعة تصميم Suhail');
  });

  it('speaks Arabic in the Arabic UI', async () => {
    await openPalette(makeCommands(), 'ar');
    expect(screen.getByRole('dialog', { name: 'الأوامر' })).toBeInTheDocument();
    expect(screen.getByRole('group', { name: 'المحادثات' })).toBeInTheDocument();
  });
});

describe('command palette: keyboard flow', () => {
  it('ArrowDown and ArrowUp move the active option and wrap at both ends', async () => {
    const { user } = await openPalette();
    await user.keyboard('{ArrowDown}');
    expect(activeOption()).toHaveTextContent('Stop all bots');
    await user.keyboard('{ArrowDown}{ArrowDown}{ArrowDown}');
    expect(activeOption()).toHaveTextContent('New chat');
    await user.keyboard('{ArrowUp}');
    expect(activeOption()).toHaveTextContent('Fix CI on Windows runner');
    expect(screen.getAllByRole('option').filter((o) => o.getAttribute('aria-selected') === 'true')).toHaveLength(1);
    expect(combo()).toHaveFocus();
  });

  it('Enter runs the active command and closes', async () => {
    const run = vi.fn();
    const { user } = await openPalette(makeCommands(run));
    await user.keyboard('{ArrowDown}{ArrowDown}{Enter}');
    expect(run).toHaveBeenCalledWith('t1');
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('typing filters, and the first match becomes active', async () => {
    const run = vi.fn();
    const { user } = await openPalette(makeCommands(run));
    await user.keyboard('{ArrowDown}');
    await user.type(combo(), 'windows');
    expect(screen.getAllByRole('option')).toHaveLength(1);
    expect(activeOption()).toHaveTextContent('Fix CI on Windows runner');
    await user.keyboard('{Enter}');
    expect(run).toHaveBeenCalledWith('t2');
  });

  it('filters Arabic labels in the English UI by their Arabic name', async () => {
    const { user } = await openPalette();
    await user.type(combo(), 'اوقف');
    expect(screen.getAllByRole('option').map((o) => o.textContent)).toEqual([expect.stringContaining('Stop all bots')]);
  });

  it('hides a group with no matches and says when nothing matches, with the count announced', async () => {
    const { user } = await openPalette();
    await user.type(combo(), 'windows');
    expect(screen.queryByRole('group', { name: 'Actions' })).toBeNull();
    expect(screen.getByRole('status')).toHaveTextContent('1');
    await user.clear(combo());
    await user.type(combo(), 'zzz');
    expect(screen.queryAllByRole('option')).toHaveLength(0);
    expect(combo()).not.toHaveAttribute('aria-activedescendant');
    expect(screen.getByText('Nothing matches “zzz”. Try another word.')).toBeInTheDocument();
    await user.keyboard('{Enter}');
    expect(screen.getByRole('dialog')).toBeInTheDocument();
  });

  it('Esc closes without running anything and gives focus back to the opener', async () => {
    const run = vi.fn();
    const { user, opener } = await openPalette(makeCommands(run));
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(run).not.toHaveBeenCalled();
    expect(opener).toHaveFocus();
  });

  it('gives focus back to the opener before the command runs, so a command can move it on', async () => {
    let focusedWhenRun: Element | null = null;
    const commands = makeCommands().map((c, i) =>
      i === 0 ? { ...c, run: () => (focusedWhenRun = document.activeElement) } : c,
    );
    const { user, opener } = await openPalette(commands);
    await user.keyboard('{Enter}');
    expect(focusedWhenRun).toBe(opener);
  });

  it('traps Tab inside the dialog', async () => {
    const { user } = await openPalette();
    await user.tab();
    expect(combo()).toHaveFocus();
    await user.tab({ shift: true });
    expect(combo()).toHaveFocus();
  });

  it('Ctrl+K inside the palette closes it again', async () => {
    const { user, opener } = await openPalette();
    await user.keyboard('{Control>}k{/Control}');
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(opener).toHaveFocus();
  });

  it('clicking an option runs it; clicking the backdrop closes', async () => {
    const run = vi.fn();
    const { user, opener } = await openPalette(makeCommands(run));
    await user.click(screen.getByRole('option', { name: /New chat/ }));
    expect(run).toHaveBeenCalledWith('new');
    await user.click(opener);
    await user.click(screen.getByTestId('palette-backdrop'));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(run).toHaveBeenCalledTimes(1);
  });

  it('hovering an option makes it the active one', async () => {
    const { user } = await openPalette();
    await user.hover(screen.getByRole('option', { name: /Fix CI/ }));
    expect(activeOption()).toHaveTextContent('Fix CI on Windows runner');
  });
});
