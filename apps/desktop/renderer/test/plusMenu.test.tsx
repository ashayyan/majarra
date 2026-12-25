import { describe, expect, it, vi } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { filterSections, PlusMenu, type PlusSection } from '../src/chat/PlusMenu';
import { foldText } from '../src/palette/foldText';
import en from '../src/i18n/en.json';

function sections(run = vi.fn(), toggle = vi.fn()): PlusSection[] {
  return [
    {
      id: 'attach',
      label: 'Attach',
      entries: [
        { id: 'files', icon: 'file', label: 'Files…', run },
        { id: 'images', icon: 'image', label: 'Images…', hint: 'or paste them', run },
      ],
    },
    { id: 'apps', label: 'Apps', entries: [{ id: 'app:n', icon: 'app', label: 'Notion', checked: true, keepOpen: true, run: toggle }] },
    { id: 'none', label: 'Empty', entries: [], note: 'Nothing yet' },
  ];
}

function renderMenu(list: PlusSection[]) {
  render(
    <PlusMenu name='Menu' sections={list} />,
  );
  return userEvent.setup();
}

describe('the composer "+" menu (2026-12-19)', () => {
  it('shows sections as labelled groups, an icon on every entry and a note for an empty one', async () => {
    const user = renderMenu(sections());
    await user.click(screen.getByRole('button', { name: 'Menu' }));
    const menu = screen.getByRole('menu');
    expect(within(menu).getByRole('group', { name: 'Attach' })).toBeInTheDocument();
    expect(within(menu).getByRole('group', { name: 'Empty' })).toHaveTextContent('Nothing yet');
    expect(within(menu).getAllByRole('separator')).toHaveLength(2);
    // The hint describes the entry; it is not part of its name.
    const images = screen.getByRole('menuitem', { name: 'Images…' });
    expect(images).toHaveAccessibleDescription('or paste them');
    expect(screen.getByRole('menuitemcheckbox', { name: 'Notion' })).toHaveAttribute('aria-checked', 'true');
  });

  it('moves with the arrows, Home and End, picks with Enter and closes with Escape back to the button', async () => {
    const run = vi.fn();
    const user = renderMenu(sections(run));
    const button = screen.getByRole('button', { name: 'Menu' });
    await user.click(button);
    expect(screen.getByRole('menuitem', { name: 'Files…' })).toHaveFocus();
    await user.keyboard('{ArrowDown}');
    expect(screen.getByRole('menuitem', { name: 'Images…' })).toHaveFocus();
    await user.keyboard('{End}');
    expect(screen.getByRole('menuitemcheckbox', { name: 'Notion' })).toHaveFocus();
    await user.keyboard('{ArrowDown}');
    expect(screen.getByRole('menuitem', { name: 'Files…' })).toHaveFocus();
    await user.keyboard('{ArrowUp}');
    expect(screen.getByRole('menuitemcheckbox', { name: 'Notion' })).toHaveFocus();
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('menu')).toBeNull();
    expect(button).toHaveFocus();
    await user.keyboard('{ArrowDown}');
    expect(screen.getByRole('menu')).toBeInTheDocument();
    await user.keyboard('{Enter}');
    expect(run).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('menu')).toBeNull();
  });

  it('an on/off entry that keeps the menu open stays open after a press', async () => {
    const toggle = vi.fn();
    const user = renderMenu(sections(vi.fn(), toggle));
    await user.click(screen.getByRole('button', { name: 'Menu' }));
    await user.click(screen.getByRole('menuitemcheckbox', { name: 'Notion' }));
    expect(toggle).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('menu')).toBeInTheDocument();
  });

  it('offers a search once it is long; typing filters and Down enters the list', async () => {
    const many: PlusSection[] = [
      {
        id: 's',
        label: 'Skills',
        entries: ['Research', 'Report', 'Table', 'Chart', 'Summary', 'Translation', 'Plan', 'Review'].map((label) => ({ id: label, icon: 'skill' as const, label, run: vi.fn() })),
      },
    ];
    const user = renderMenu(many);
    await user.click(screen.getByRole('button', { name: 'Menu' }));
    const search = screen.getByRole('searchbox', { name: en.composerSearch });
    expect(search).toHaveFocus();
    await user.type(search, 'research');
    expect(screen.getAllByRole('menuitem').map((m) => m.textContent)).toEqual(['Research']);
    await user.keyboard('{ArrowDown}');
    expect(screen.getByRole('menuitem', { name: 'Research' })).toHaveFocus();
    await user.clear(search);
    await user.type(search, 'zzz');
    expect(screen.getByText(en.composerNoMatch)).toBeInTheDocument();
  });

  it('filters by label, hint and section, and folds case and accents', () => {
    expect(foldText('Über')).toBe(foldText('uber'));
    const out = filterSections(sections(), 'notion');
    expect(out.map((s) => s.id)).toEqual(['apps']);
    expect(filterSections(sections(), '').map((s) => s.id)).toEqual(['attach', 'apps', 'none']);
  });
});
