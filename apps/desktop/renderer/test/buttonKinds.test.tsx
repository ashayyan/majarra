import { describe, expect, it, vi } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { FactItem } from '../src/memory/FactItem';
import { createMockBridge, SAMPLE_MEMORY } from '../src/mockBridge';
import { allSheets, rulesOf, sheet } from './styleSheet';

// UX-11: the button kinds, icon buttons, and list rows whose actions show on hover or keyboard focus.
const ui = sheet('ui.css');
const rule = (selector: string) => rulesOf(ui, selector);
const KINDS = ['.btn-primary', '.btn-quiet', '.btn-bad', '.btn-bad-fill', '.btn-small', '.btn-icon'];

describe('UX-11 button kinds', () => {
  it('defines every kind once, in ui.css, with no shadow and no border', () => {
    expect(rule('.btn')).toMatch(/border:\s*0/);
    for (const kind of KINDS) {
      expect(rule(kind), kind).not.toBe('');
      expect(rule(kind), kind).not.toMatch(/box-shadow|border:/);
    }
    for (const [file, css] of allSheets()) {
      if (file === 'styles/ui.css') continue;
      for (const kind of KINDS) expect(rulesOf(css, kind), `${file} restyles ${kind}`).toBe('');
    }
  });

  it('fills the one main action with the text colour, and writes the ones that destroy in red', () => {
    expect(rule('.btn-primary')).toMatch(/color:\s*var\(--on-ink\);\s*background:\s*var\(--ink\)/);
    expect(rule('.btn-quiet')).toMatch(/background:\s*transparent/);
    expect(rule('.btn-bad')).toMatch(/color:\s*var\(--bad\)/);
    expect(rule('.btn-bad-fill')).toMatch(/background:\s*var\(--bad\)/);
  });

  it('a pressed toggle looks different when it is on', () => {
    expect(rule(".btn[aria-pressed='true']")).toMatch(/background:\s*var\(--press\);\s*box-shadow:\s*inset 0 0 0 1px var\(--control\)/);
    expect(rule(".btn-icon[aria-pressed='true']")).toMatch(/background:\s*var\(--hover\)/);
  });

  it('makes icon buttons as square as a control', () => {
    expect(rule('.btn-icon')).toMatch(/inline-size:\s*var\(--control-h\)/);
  });
});

describe('UX-11 rows of a list', () => {
  it('hides row actions with opacity only, so Tab still reaches them', () => {
    const shell = sheet('shell.css');
    const hidden = rulesOf(shell, '.side-acts');
    expect(hidden).toMatch(/opacity:\s*0/);
    expect(hidden).not.toMatch(/display:\s*none|visibility:\s*hidden/);
    expect(rulesOf(shell, '.side-row:is(:hover, :focus-within) .side-acts')).toMatch(/opacity:\s*1/);
    // Touch has no hover, so there they stay.
    expect(shell).toMatch(/@media \(hover: none\)\s*{[^@]*\.side-acts\s*{[^}]*opacity:\s*1/);
  });

  const found = SAMPLE_MEMORY.find((f) => f.supersededBy === null);
  if (!found) throw new Error('missing sample fact');
  const fact = found;

  function renderFact(pinned: boolean, onPin = vi.fn(), onEdit = vi.fn()) {
    render(
      <ul>
          <FactItem
            bridge={createMockBridge()}
            held={false}
            entry={{ fact: { ...fact, pinned }, earlier: [] }}
            mode="view"
            showEarlier={false}
            busy={false}
            onEdit={onEdit}
            onAskForget={vi.fn()}
            onBack={vi.fn()}
            onKeep={vi.fn()}
            onSave={vi.fn()}
            onForget={vi.fn()}
            onPin={onPin}
          />
        </ul>,
    );
    return { onPin, onEdit };
  }

  it('a fact row has one visible action (Edit) and a named menu with Always read and Forget (F14)', async () => {
    const user = userEvent.setup();
    renderFact(false);
    const row = screen.getByRole('listitem');
    const buttons = within(row).getAllByRole('button');
    expect(buttons.map((b) => b.textContent?.trim())).toEqual(['Edit', '']);
    const more = within(row).getByRole('button', { name: /^More for / });
    expect(more).toHaveAttribute('aria-haspopup', 'menu');
    expect(more).toHaveAttribute('aria-expanded', 'false');
    expect(within(row).queryByText('Always read')).toBeNull();
    await user.click(more);
    expect(within(row).getAllByRole('menuitem').map((i) => i.textContent)).toEqual(['Always read', 'Forget']);
  });

  it('keyboard reaches Edit, then the menu, and presses Always read there', async () => {
    const user = userEvent.setup();
    const { onPin, onEdit } = renderFact(true);
    // A pinned fact says so in words, not only in the menu.
    expect(screen.getByText('Always read')).toBeInTheDocument();
    await user.tab();
    expect(screen.getByRole('button', { name: 'Edit' })).toHaveFocus();
    await user.keyboard('{Enter}');
    expect(onEdit).toHaveBeenCalledOnce();
    await user.tab();
    expect(screen.getByRole('button', { name: /^More for / })).toHaveFocus();
    await user.keyboard('{Enter}');
    expect(screen.getByRole('menuitem', { name: 'Stop always reading' })).toHaveFocus();
    await user.keyboard('{Enter}');
    expect(onPin).toHaveBeenCalledOnce();
  });
});
