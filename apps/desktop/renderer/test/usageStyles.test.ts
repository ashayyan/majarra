import { describe, expect, it } from 'vitest';
import { expectEasedMotion, expectFocusRing, read, rulesOf, sheet } from './styleSheet';

const css = sheet('usage.css');
const rule = (selector: string) => rulesOf(css, selector);

describe('P1-F3 usage styles', () => {
  it('is loaded by the app', () => {
    expect(read('src/main.tsx')).toContain("import './styles/usage.css'");
  });

  it('takes colours only from the tokens, never a literal', () => {
    expect(css).not.toMatch(/#[0-9a-f]{3,8}\b/i);
    expect(css).not.toMatch(/\b(rgb|hsl)a?\((?!0 0 0 \/)/);
  });

  it('paints the picked day in the text colour and every other day quietly', () => {
    expect(rule(".usage-bar-btn[aria-pressed='true'] .usage-bar")).toMatch(/background:\s*var\(--ink\)/);
    expect(rule('.usage-bar')).toMatch(/background:\s*var\(--control\)/);
  });

  it('eases, and does not move at all under reduced motion', () => {
    expect(rule('.usage-bar')).toMatch(/animation:\s*usage-rise/);
    expectEasedMotion(css);
    expect(css).toMatch(/prefers-reduced-motion:\s*reduce[^]*\.usage-bar[^]*animation:\s*none/);
    expect(rule(".usage-plot[data-motion='still'] .usage-bar")).toMatch(/animation:\s*none/);
  });

  it('lines up figures that stack in a column, and leaves the rest to read as text', () => {
    // Mona Sans slashes its tabular zero, so tabular figures stay where digits must line up.
    for (const sel of ['.usage-table', '.usage-grid-label']) expect(rule(sel), sel).toMatch(/font-variant-numeric:\s*tabular-nums/);
    for (const sel of ['.usage-cap-caption', '.usage-bar-day']) expect(rule(sel), sel).not.toMatch(/tabular-nums/);
  });

  it('shows the focus on every control', () => {
    for (const sel of ['.usage-bar-btn:focus-visible', '.usage-metric-btn:focus-visible', '.usage-table-wrap:focus-visible']) expectFocusRing(css, sel);
  });

  it('P9-F1: the cache share by conversation and the savings switches fit 360 px', () => {
    // Tables scroll inside their own region; the summary and the hint wrap instead of widening the page.
    expect(rule('.usage-threads > summary')).toMatch(/max-inline-size:\s*100%/);
    expect(rule('.usage-threads > summary')).toMatch(/inline-size:\s*auto/);
    expect(rule('.usage-savings')).toMatch(/border-block-start:\s*1px solid var\(--line\)/);
    expect(rule('.usage-savings .field-hint')).toMatch(/overflow-wrap:\s*anywhere/);
    expect(rule('.usage-savings .phone-check')).toMatch(/align-items:\s*flex-start/);
    const block = css.slice(css.indexOf('.usage-threads'));
    for (const [, n] of block.matchAll(/(?:min-)?inline-size:\s*(\d+)px/g)) expect(Number(n)).toBeLessThanOrEqual(328);
    expect(block).not.toMatch(/(?:^|[\s;{])(?:min-)?width:/m);
  });
});
