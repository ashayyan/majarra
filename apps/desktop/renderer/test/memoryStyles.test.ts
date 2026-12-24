import { describe, expect, it } from 'vitest';
import { expectEasedMotion, expectFocusRing, expectLogicalSides, read, rulesOf, sheet } from './styleSheet';

const css = sheet('memory.css');
const rule = (selector: string) => rulesOf(css, selector);

const ui = sheet('ui.css');

describe('P2-F3 memory panel styles', () => {
  it('is loaded by the app', () => {
    expect(read('src/main.tsx')).toContain("import './styles/memory.css'");
  });

  it('uses logical sides only', () => {
    expectLogicalSides(css);
  });

  it('opens as the same dialog as Skills, eases in and holds still under reduced motion', () => {
    for (const file of ['src/memory/MemoryPanel.tsx', 'src/skills/SkillsPopup.tsx']) {
      expect(read(file), file).toContain('className="sheet dialog-tall"');
      expect(read(file), file).toContain('<CloseButton onClose={close} />');
    }
    expect(rulesOf(ui, '.sheet')).toMatch(/animation:\s*menu-in/);
    expectEasedMotion(css);
    expect(ui).toMatch(/:is\(\.sheet,[^)]*\)\[data-motion='still'\]\s*{\s*animation:\s*none/);
    expect(sheet('app.css')).toMatch(/prefers-reduced-motion:\s*reduce[^]*animation:\s*none !important/);
  });

  it('shows the focus on the scopes and the two views', () => {
    expectFocusRing(css, '.scope-tab:focus-visible');
    // Remembered and Skills are the shared tabs, with the shared ring.
    expect(read('src/memory/MemoryPanel.tsx')).toContain('className="tabs memory-views"');
  });

  it('lists what is remembered as plain rows, not boxes', () => {
    for (const sel of ['.memory-facts', '.fact-meta']) expect(rule(sel), sel).not.toMatch(/background|box-shadow|border:/);
    expect(css).not.toMatch(/--raise/);
  });

  it('fills the chosen scope, and asks before forgetting in its own box with a red button', () => {
    expect(rule(".scope-tab[aria-selected='true']")).toMatch(/background:\s*var\(--hover\)/);
    expect(rulesOf(ui, '.fact-forget')).toMatch(/background:\s*var\(--raise\)/);
    expect(rulesOf(ui, '.btn-bad-fill')).toMatch(/background:\s*var\(--bad\)/);
  });
});
