import { describe, expect, it } from 'vitest';
import { expectEasedMotion, expectFocusRing, expectLogicalSides, read, rulesOf, sheet } from './styleSheet';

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
    expect(stack).toMatch(/max-block-size:\s*calc\(100vh - /);
    expect(stack).toMatch(/overflow-y:\s*auto/);
  });

  it('shows the focus on its own control', () => {
    expectFocusRing(css, '.routine-advanced-toggle:focus-visible');
  });

  it('dims a paused routine; colours only through the tokens', () => {
    expect(rule(".routine-mark[data-enabled='false']")).toMatch(/opacity/);
    expect(css).not.toMatch(/#[0-9a-f]{3,8}\b/i);
  });
});
