import { describe, expect, it } from 'vitest';
import { expectEasedMotion, expectFocusRing, expectLogicalSides, read, rulesOf, sheet } from './styleSheet';

const css = sheet('rooms.css');
const rule = (selector: string) => rulesOf(css, selector);

describe('P2-F2 room styles', () => {
  it('is loaded by the app', () => {
    expect(read('src/main.tsx')).toContain("import './styles/rooms.css'");
  });

  it('uses logical sides only', () => {
    expectLogicalSides(css);
  });

  it('draws in smoothly and holds still under reduced motion', () => {
    expect(rule('.room-hero-sky')).toMatch(/animation:\s*room-draw/);
    expectEasedMotion(css);
    expect(rule(".room-sheet[data-motion='still'] .room-hero-sky")).toMatch(/animation:\s*none/);
    expect(css).toMatch(/prefers-reduced-motion:\s*reduce[^]*\.room-hero-sky\s*{\s*animation:\s*none/);
  });

  it('shows the focus on every member and every room', () => {
    expectFocusRing(css, '.member-choice:has(input:focus-visible)');
    expectFocusRing(sheet('shell.css'), '.room-pick:focus-visible');
  });

  it('fills the picked members and the active @option', () => {
    expect(rule('.member-choice[data-picked]')).toMatch(/background:\s*var\(--hover\)/);
    expect(rulesOf(sheet('chat.css'), ".mention-option[aria-selected='true']")).toMatch(/background:\s*var\(--pop-hover\)/);
    expect(rule('.room-sky-link i')).toMatch(/inline-size:\s*var\(--dot\)/);
  });
});
