import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { I18nProvider } from '../src/i18n';
import { FactItem } from '../src/memory/FactItem';
import { LineIcon } from '../src/icons/LineIcon';
import { SAMPLE_MEMORY } from '../src/mockBridge';

// UX-11 (DESIGN.md F4, F14; STYLE.md §6): four button kinds, icon buttons, and list rows whose
// actions show on hover or keyboard focus.
const read = (path: string) => readFileSync(join(process.cwd(), path), 'utf8');
const strip = (css: string) => css.replace(/\/\*[\s\S]*?\*\//g, '');
const app = strip(read('src/styles/app.css'));
const rule = (selector: string) => {
  const at = app.indexOf(`${selector} {`);
  return at < 0 ? '' : app.slice(at, app.indexOf('}', at));
};

describe('UX-11 button kinds', () => {
  it('defines every kind once, in app.css, with no hard shadow', () => {
    for (const kind of ['.btn-primary', '.btn-ghost', '.btn-outline', '.btn-danger', '.btn-ember', '.btn-small', '.btn-icon']) {
      expect(rule(kind), kind).not.toBe('');
      expect(rule(kind), kind).not.toMatch(/box-shadow/);
    }
    const others = readdirSync('src/styles').filter((f) => f !== 'app.css' && f.endsWith('.css'));
    for (const file of others) {
      const css = strip(read(`src/styles/${file}`));
      for (const kind of ['btn-primary', 'btn-ghost', 'btn-outline', 'btn-danger', 'btn-ember', 'btn-small', 'btn-icon']) {
        expect(css, `${file} restyles .${kind} at top level`).not.toMatch(new RegExp(`(^|\\n)\\.${kind}\\s*[{,]`));
      }
    }
  });

  it('keeps secondaries borderless and only the outline kind bordered', () => {
    expect(rule('.btn-ghost')).toMatch(/border:\s*0/);
    expect(rule('.btn-danger')).toMatch(/border:\s*0/);
    expect(rule('.btn-outline')).toMatch(/border:\s*var\(--border-card\) solid var\(--control\)/);
    expect(rule('.btn-danger')).toMatch(/color:\s*var\(--ember\)/);
  });

  it('makes icon buttons as square as a control', () => {
    expect(rule('.btn-icon')).toMatch(/inline-size:\s*var\(--control-h\)/);
  });

  it('draws line icons in the text colour and hides them from screen readers', () => {
    const { container } = render(<LineIcon name="pin" />);
    const svg = container.querySelector('svg');
    expect(svg).toHaveAttribute('aria-hidden', 'true');
    expect(svg).toHaveAttribute('stroke', 'currentColor');
    expect(svg).toHaveAttribute('stroke-width', '1.5');
  });
});

describe('UX-11 list rows', () => {
  it('hides row actions with opacity only, so Tab still reaches them', () => {
    const hidden = rule('.row-actions [data-row-hover]');
    expect(hidden).toMatch(/opacity:\s*0/);
    expect(hidden).not.toMatch(/display:\s*none|visibility:\s*hidden/);
    expect(app).toMatch(/\.list-row:focus-within \.row-actions \[data-row-hover\]/);
    expect(app).toMatch(/\.list-row:hover \.row-actions \[data-row-hover\]/);
    expect(app).toMatch(/@media \(hover: none\)\s*{\s*\.row-actions \[data-row-hover\]\s*{\s*opacity:\s*1/);
  });

  const found = SAMPLE_MEMORY.find((f) => f.supersededBy === null);
  if (!found) throw new Error('missing sample fact');
  const fact = found;

  function renderFact(pinned: boolean, onPin = vi.fn(), onEdit = vi.fn()) {
    render(
      <I18nProvider locale="en">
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
        </ul>
      </I18nProvider>,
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
