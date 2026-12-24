import { describe, expect, it } from 'vitest';
import { expectEasedMotion, expectFocusRing, read, rulesOf, sheet } from './styleSheet';

const css = sheet('usage.css');
const rule = (selector: string) => rulesOf(css, selector);

describe('usage styles', () => {
  it('is loaded by the app', () => {
    expect(read('src/main.tsx')).toContain("import './styles/usage.css'");
  });

  it('takes colours only from the tokens, never a literal', () => {
    expect(css).not.toMatch(/#[0-9a-f]{3,8}\b/i);
    expect(css).not.toMatch(/\b(rgb|hsl)a?\((?!0 0 0 \/)/);
  });

  it('paints charts in the six chart colours, and nothing else in them', () => {
    for (const n of [1, 2, 3, 4, 5, 6]) expect(rule(`[data-c='${n}']`)).toMatch(new RegExp(`background:\\s*var\\(--c-${n}\\)`));
    // Sun is for "needs you": a limit's bar takes it from the kit, no chart does.
    expect(css).not.toMatch(/--sun/);
  });

  it('marks the picked day with a band behind it, not another bar colour', () => {
    expect(css).toMatch(/\.day-chart-day\[data-picked\] > \.day-chart-slot \{\s*background:\s*var\(--hover\)/);
    expect(rule(".day-chart-day[data-picked] > .day-chart-label")).toMatch(/color:\s*var\(--ink\)/);
  });

  it('eases, and does not move at all under reduced motion', () => {
    expect(rule('.day-chart-bar')).toMatch(/animation:\s*day-rise/);
    expectEasedMotion(css);
    expect(css).toMatch(/prefers-reduced-motion:\s*reduce[^]*\.day-chart-bar[^]*animation:\s*none/);
    expect(rule(".day-chart-plot[data-motion='still'] .day-chart-bar")).toMatch(/animation:\s*none/);
  });

  it('lines up the figures of a column, and only those: the tabular zero is a slashed one', () => {
    expect(rule('.usage-table td.num')).toMatch(/font-variant-numeric:\s*tabular-nums/);
    expect(css.match(/tabular-nums/g)).toHaveLength(1);
  });

  it('shows the focus on a day of the chart', () => {
    expectFocusRing(css, '.day-chart-days:focus-visible > [data-at] > .day-chart-slot');
  });

  it('puts the numbers under the bar in a narrow column, so they never lie over it', () => {
    const narrow = css.slice(css.indexOf('@container usage (max-width: 620px)'));
    expect(narrow).toMatch(/\.limit \{\s*grid-template-columns:\s*minmax\(0, 1fr\)/);
    expect(narrow).toMatch(/\.limit-row > \.bar \{\s*order:\s*1;\s*grid-column:\s*1 \/ -1/);
  });

  it('fits 360 px: folds and hints wrap, tables scroll in their own region', () => {
    expect(rule('.usage-more > summary')).toMatch(/max-inline-size:\s*100%/);
    expect(rule('.usage-more > summary')).toMatch(/min-block-size:\s*32px/);
    expect(rule('.usage-savings .field-hint')).toMatch(/overflow-wrap:\s*anywhere/);
    expect(rule('.usage-table-wrap')).toMatch(/overflow-x:\s*auto/);
    expect(css).not.toMatch(/(?:^|[\s;{])(?:min-)?width:\s*\d/m);
  });
});
