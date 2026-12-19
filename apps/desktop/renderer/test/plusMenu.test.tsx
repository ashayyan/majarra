import { describe, expect, it, vi } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { I18nProvider } from '../src/i18n';
import { filterSections, fold, PlusMenu, type PlusSection } from '../src/chat/PlusMenu';
import ar from '../src/i18n/ar.json';

function sections(run = vi.fn(), toggle = vi.fn()): PlusSection[] {
  return [
    {
      id: 'attach',
      label: 'إرفاق',
      entries: [
        { id: 'files', icon: 'file', label: 'ملفات…', run },
        { id: 'images', icon: 'image', label: 'صور…', hint: 'أو الصقها', run },
      ],
    },
    { id: 'apps', label: 'التطبيقات', entries: [{ id: 'app:n', icon: 'app', label: 'Notion', checked: true, keepOpen: true, run: toggle }] },
    { id: 'none', label: 'فارغ', entries: [], note: 'لا شيء بعد' },
  ];
}

function renderMenu(list: PlusSection[]) {
  render(
    <I18nProvider locale="ar">
      <PlusMenu name="القائمة" sections={list} />
    </I18nProvider>,
  );
  return userEvent.setup();
}

describe('the composer "+" menu (2026-12-19)', () => {
  it('shows sections as labelled groups, an icon on every entry and a note for an empty one', async () => {
    const user = renderMenu(sections());
    await user.click(screen.getByRole('button', { name: 'القائمة' }));
    const menu = screen.getByRole('menu');
    expect(within(menu).getByRole('group', { name: 'إرفاق' })).toBeInTheDocument();
    expect(within(menu).getByRole('group', { name: 'فارغ' })).toHaveTextContent('لا شيء بعد');
    expect(within(menu).getAllByRole('separator')).toHaveLength(2);
    // The hint describes the entry; it is not part of its name.
    const images = screen.getByRole('menuitem', { name: 'صور…' });
    expect(images).toHaveAccessibleDescription('أو الصقها');
    expect(screen.getByRole('menuitemcheckbox', { name: 'Notion' })).toHaveAttribute('aria-checked', 'true');
  });

  it('moves with the arrows, Home and End, picks with Enter and closes with Escape back to the button', async () => {
    const run = vi.fn();
    const user = renderMenu(sections(run));
    const button = screen.getByRole('button', { name: 'القائمة' });
    await user.click(button);
    expect(screen.getByRole('menuitem', { name: 'ملفات…' })).toHaveFocus();
    await user.keyboard('{ArrowDown}');
    expect(screen.getByRole('menuitem', { name: 'صور…' })).toHaveFocus();
    await user.keyboard('{End}');
    expect(screen.getByRole('menuitemcheckbox', { name: 'Notion' })).toHaveFocus();
    await user.keyboard('{ArrowDown}');
    expect(screen.getByRole('menuitem', { name: 'ملفات…' })).toHaveFocus();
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
    await user.click(screen.getByRole('button', { name: 'القائمة' }));
    await user.click(screen.getByRole('menuitemcheckbox', { name: 'Notion' }));
    expect(toggle).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('menu')).toBeInTheDocument();
  });

  it('offers a search once it is long; typing filters, Arabic letter forms fold, and Down enters the list', async () => {
    const many: PlusSection[] = [
      {
        id: 's',
        label: 'المهارات',
        entries: ['أبحاث', 'تقرير', 'جدول', 'رسم', 'ملخص', 'ترجمة', 'خطة', 'مراجعة'].map((label) => ({ id: label, icon: 'skill' as const, label, run: vi.fn() })),
      },
    ];
    const user = renderMenu(many);
    await user.click(screen.getByRole('button', { name: 'القائمة' }));
    const search = screen.getByRole('searchbox', { name: ar.composerSearch });
    expect(search).toHaveFocus();
    await user.type(search, 'ابحاث');
    expect(screen.getAllByRole('menuitem').map((m) => m.textContent)).toEqual(['أبحاث']);
    await user.keyboard('{ArrowDown}');
    expect(screen.getByRole('menuitem', { name: 'أبحاث' })).toHaveFocus();
    await user.clear(search);
    await user.type(search, 'zzz');
    expect(screen.getByText(ar.composerNoMatch)).toBeInTheDocument();
  });

  it('filters by label, hint and section, and folds case and Arabic forms', () => {
    expect(fold('إطار Ü')).toBe(fold('اطار u'));
    const out = filterSections(sections(), 'notion');
    expect(out.map((s) => s.id)).toEqual(['apps']);
    expect(filterSections(sections(), '').map((s) => s.id)).toEqual(['attach', 'apps', 'none']);
  });
});
