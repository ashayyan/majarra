import { describe, expect, it, vi } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { FactItem } from '../src/memory/FactItem';
import { SAMPLE_MEMORY } from '../src/mockBridge';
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
    const hidden = rule('.row-actions [data-row-hover]');
    expect(hidden).toMatch(/opacity:\s*0/);
    expect(hidden).not.toMatch(/display:\s*none|visibility:\s*hidden/);
    expect(ui).toMatch(/\.list-row:focus-within \.row-actions \[data-row-hover\]/);
    expect(ui).toMatch(/\.list-row:hover \.row-actions \[data-row-hover\]/);
    expect(ui).toMatch(/@media \(hover: none\)\s*{\s*\.row-actions \[data-row-hover\]\s*{\s*opacity:\s*1/);
  });

  const found = SAMPLE_MEMORY.find((f) => f.supersededBy === null);
  if (!found) throw new Error('missing sample fact');
  const fact = found;

  function renderFact(pinned: boolean, onPin = vi.fn(), onEdit = vi.fn()) {
    render(
      <ul>
          <FactItem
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

  it('a fact row has one text action (Edit) and Always read as a named pin icon (F14)', () => {
    renderFact(false);
    const row = screen.getByRole('listitem');
    const buttons = within(row).getAllByRole('button');
    expect(buttons.map((b) => b.textContent?.trim())).toEqual(['', 'Edit']);
    const pin = within(row).getByRole('button', { name: 'Always read' });
    expect(pin).toHaveAttribute('title', 'Always read');
    expect(pin).toHaveAttribute('aria-pressed', 'false');
    expect(pin).toHaveAttribute('data-row-hover');
    expect(pin.closest('.list-row')).not.toBeNull();
  });

  it('keyboard reaches the pin and presses it', async () => {
    const user = userEvent.setup();
    const { onPin, onEdit } = renderFact(true);
    await user.tab();
    expect(screen.getByRole('button', { name: 'Always read' })).toHaveFocus();
    expect(screen.getByRole('button', { name: 'Always read' })).toHaveAttribute('aria-pressed', 'true');
    await user.keyboard('{Enter}');
    expect(onPin).toHaveBeenCalledOnce();
    await user.tab();
    expect(screen.getByRole('button', { name: 'Edit' })).toHaveFocus();
    await user.keyboard('{Enter}');
    expect(onEdit).toHaveBeenCalledOnce();
  });
});
