import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

// P1-F3: Vitest blanks CSS imports, so the brand rules are checked on the stylesheet itself.
const read = (path: string) => readFileSync(join(process.cwd(), path), 'utf8');
const css = read('src/styles/usage.css').replace(/\/\*[\s\S]*?\*\//g, '');
/** The block of the rule whose selector is `selector`, written at the start of a line. */
const rule = (selector: string) => {
  const at = css.search(new RegExp(`^${selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')} \\{`, 'm'));
  return at < 0 ? '' : css.slice(at, css.indexOf('}', at));
};

describe('P1-F3 usage styles (BRAND.md §3-§8)', () => {
  it('is loaded by the app', () => {
    expect(read('src/main.tsx')).toContain("import './styles/usage.css'");
  });

  it('follows both themes: colours only through the theme tokens, never a literal', () => {
    expect(css).not.toMatch(/#[0-9a-f]{3,8}\b/i);
    expect(css).not.toMatch(/\b(rgb|hsl)a?\((?!0 0 0 \/)/);
  });

  it('paints the picked day in solid ember and every other day as a quiet engraving', () => {
    expect(rule(".usage-bar-btn[aria-pressed='true'] .usage-bar")).toMatch(/background:\s*var\(--primary\)/);
    expect(rule('.usage-bar')).toMatch(/repeating-linear-gradient/);
    // The hatch must read: control strokes over a muted warm ground, 3:1 or better.
    expect(rule('.usage-bar')).toMatch(/var\(--control\)/);
    expect(rule('.usage-bar')).toMatch(/var\(--muted\)/);
  });

  it('moves only in steps, and not at all under reduced motion', () => {
    const animations = [...css.matchAll(/animation:\s*([^;]+);/g)].map((m) => m[1] ?? '');
    expect(animations.length).toBeGreaterThan(0);
    for (const a of animations) expect(a === 'none' || /steps\(/.test(a), a).toBe(true);
    expect(css).not.toMatch(/transition:/);
    expect(css).toMatch(/prefers-reduced-motion:\s*reduce[^]*\.usage-bar[^]*animation:\s*none/);
    expect(rule(".usage-plot[data-motion='still'] .usage-bar")).toMatch(/animation:\s*none/);
  });

  it('sets small numbers in Plex with tabular figures; Jersey 10 stays with the KPI classes', () => {
    expect(css).not.toMatch(/var\(--f-num\)/);
    for (const sel of ['.usage-table', '.usage-bar-day', '.usage-grid-label', '.usage-tip', '.usage-cap-caption']) {
      expect(rule(sel), sel).toMatch(/font-variant-numeric:\s*tabular-nums/);
    }
  });

  it('keeps to the small squircle radii and no smooth blur', () => {
    for (const m of css.matchAll(/border-radius:\s*([^;]+);/g)) {
      const v = (m[1] ?? '').trim();
      expect(v === 'inherit' || /var\(--radius-[sml]\)/.test(v) || /^[0-9]px/.test(v), v).toBe(true);
    }
    expect(css).not.toMatch(/blur\(/);
  });

  it('gives every control the 4px gold focus ring', () => {
    expect(css).toMatch(/\.usage-bar-btn:focus-visible[^{]*\{\s*outline:\s*var\(--focus-width\) solid var\(--gold\)/);
  });

  it('P9-F1: the cache share by conversation and the savings switches fit 360 px', () => {
    // Tables scroll inside their own region; the summary and the hint wrap instead of widening the page.
    expect(rule('.usage-threads > summary')).toMatch(/max-inline-size:\s*100%/);
    expect(rule('.usage-threads > summary')).toMatch(/inline-size:\s*auto/);
    expect(rule('.usage-savings')).toMatch(/border-block-start:\s*1px solid var\(--line\)/);
    expect(rule('.usage-savings .field-hint')).toMatch(/overflow-wrap:\s*anywhere/);
    expect(rule('.usage-savings .phone-check')).toMatch(/align-items:\s*flex-start/);
    const block = css.slice(css.indexOf('/* ---------- Cache share by conversation'));
    for (const [, n] of block.matchAll(/(?:min-)?inline-size:\s*(\d+)px/g)) expect(Number(n)).toBeLessThanOrEqual(328);
    expect(block).not.toMatch(/(?:^|[\s;{])(?:min-)?width:/m);
  });
});
