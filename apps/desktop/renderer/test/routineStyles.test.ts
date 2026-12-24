import { describe, expect, it } from 'vitest';
import { expectEasedMotion, expectLogicalSides, read, rulesOf, sheet } from './styleSheet';

const css = sheet('routines.css');
const rule = (selector: string) => rulesOf(css, selector);

const notices = sheet('notices.css');

describe('P5-F4 routine styles', () => {
  it('is loaded by the app', () => {
    expect(read('src/main.tsx')).toContain("import './styles/routines.css'");
  });

  it('uses logical sides only', () => {
    expectLogicalSides(css);
  });

  it('eases a notice in, and holds still under reduced motion', () => {
    expect(rulesOf(notices, '.routine-notice')).toMatch(/animation:\s*routine-notice-in/);
    expectEasedMotion(css);
    expectEasedMotion(notices);
    expect(notices).toMatch(/prefers-reduced-motion:\s*reduce[^]*\.routine-notice\s*{\s*animation:\s*none/);
  });

  it('keeps every notice reachable on a short window: the stack scrolls inside the window (P11-B2)', () => {
    const stack = rulesOf(notices, '.app-notices');
    // In the sidebar's column, and across the foot of a narrow window.
    for (const side of ["[data-side]", "[data-side='drawer']"]) expect(rulesOf(notices, `.shell${side} > .app-notices`), side).toMatch(/max-block-size:\s*min\(\d+vh, /);
    expect(stack).toMatch(/overflow-y:\s*auto/);
  });

  it('says a paused or failed routine in words beside the dimmed mark; colours only through the tokens', () => {
    expect(rule(".routine-mark[data-enabled='false']")).toMatch(/opacity/);
    expect(rule('.routine-row-mark[data-bad]')).toMatch(/color:\s*var\(--bad\)/);
    expect(css).not.toMatch(/#[0-9a-f]{3,8}\b/i);
  });

  it('a day is a rule and a heading, never a card', () => {
    expect(rule('.routine-day')).toMatch(/border-block-start:\s*1px solid var\(--line\)/);
    expect(rule('.routine-day')).not.toMatch(/background|border-radius|box-shadow/);
  });
});
