import { describe, expect, it } from 'vitest';
import { expectEasedMotion, expectFocusRing, expectLogicalSides, read, rulesOf, sheet } from './styleSheet';

const css = sheet('logbook.css');
const rule = (selector: string) => rulesOf(css, selector);

describe('P4-F1 logbook styles', () => {
  it('is loaded by the app', () => {
    expect(read('src/main.tsx')).toContain("import './styles/logbook.css'");
  });

  it('uses logical sides only', () => {
    expectLogicalSides(css);
  });

  it('takes colours only through the tokens, never a literal', () => {
    expect(css).not.toMatch(/#[0-9a-f]{3,8}\b/i);
    expect(css).not.toMatch(/\b(rgb|hsl)a?\(/);
  });

  it('lights the live lamp, brings a new line in, fills the picked filter and shows the focus', () => {
    expect(rule('.logbook-live-lamp')).toMatch(/background:\s*var\(--ink\)/);
    expect(rule(".logbook-entry[data-fresh='true']")).toMatch(/animation:\s*logbook-arrive/);
    expect(rule(".logbook-chip[aria-pressed='true']")).toMatch(/background:\s*var\(--hover\)/);
    expectFocusRing(css, '.logbook-entry:focus-visible');
    expectFocusRing(sheet('runpanel.css'), '.run-logbook:focus-visible');
  });

  it('eases, and does not move at all under reduced motion (the lamp holds still, lit)', () => {
    expect(rule('.logbook-live-lamp')).toMatch(/animation:\s*logbook-live-step/);
    expectEasedMotion(css);
    expect(css).toMatch(/prefers-reduced-motion:\s*reduce[^]*\.logbook-live-lamp[^]*animation:\s*none/);
    expect(rule(".logbook-live[data-motion='still'] .logbook-live-lamp")).toMatch(/animation:\s*none/);
    expect(rule(".logbook-days[data-motion='still'] .logbook-entry")).toMatch(/animation:\s*none/);
  });

  it('lines the times up with tabular figures', () => {
    expect(rule('.logbook-time')).toMatch(/font-variant-numeric:\s*tabular-nums/);
  });
});
