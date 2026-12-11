import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

// P4-F1: Vitest blanks CSS imports, so the brand rules are checked on the stylesheet itself.
const read = (path: string) => readFileSync(join(process.cwd(), path), 'utf8');
const css = read('src/styles/logbook.css').replace(/\/\*[\s\S]*?\*\//g, '');
const rule = (selector: string) => {
  const at = css.search(new RegExp(`^${selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')} \\{`, 'm'));
  return at < 0 ? '' : css.slice(at, css.indexOf('}', at));
};

describe('P4-F1 logbook styles (BRAND.md §3-§8)', () => {
  it('is loaded by the app', () => {
    expect(read('src/main.tsx')).toContain("import './styles/logbook.css'");
  });

  it('uses logical sides only', () => {
    expect(css).not.toMatch(
      /\b(margin|padding|border)-(left|right)\b|(^|[\s;{])(left|right)\s*:|text-align:\s*(left|right)|float:\s*(left|right)/m,
    );
  });

  it('follows both themes: colours only through the tokens, never a literal', () => {
    expect(css).not.toMatch(/#[0-9a-f]{3,8}\b/i);
    expect(css).not.toMatch(/\b(rgb|hsl)a?\(/);
  });

  it('keeps gold for the live lamp, a line that just arrived, the picked filter and focus', () => {
    expect(rule('.logbook-live-lamp')).toMatch(/background:\s*var\(--gold\)/);
    expect(rule(".logbook-entry[data-fresh='true']")).toMatch(/border-inline-start-color:\s*var\(--gold\)/);
    expect(rule(".logbook-chip[aria-pressed='true']")).toMatch(/var\(--gold\)/);
    expect(css).toMatch(/\.logbook-entry:focus-visible[^{]*\{\s*outline:\s*var\(--focus-width\) solid var\(--gold\)/);
    expect(rule('.run-logbook:focus-visible')).toMatch(/outline:\s*var\(--focus-width\) solid var\(--gold\)/);
  });

  it('moves only in steps, and not at all under reduced motion (the lamp holds still, lit)', () => {
    const animations = [...css.matchAll(/animation:\s*([^;]+);/g)].map((m) => m[1] ?? '');
    expect(animations.length).toBeGreaterThan(0);
    for (const a of animations) expect(a === 'none' || /steps\(/.test(a), a).toBe(true);
    expect(css).not.toMatch(/transition:/);
    expect(css).toMatch(/prefers-reduced-motion:\s*reduce[^]*\.logbook-live-lamp[^]*animation:\s*none/);
    expect(rule(".logbook-live[data-motion='still'] .logbook-live-lamp")).toMatch(/animation:\s*none/);
    expect(rule(".logbook-days[data-motion='still'] .logbook-entry")).toMatch(/animation:\s*none/);
  });

  it('sets times in Plex with tabular figures; no Jersey 10 at small sizes', () => {
    expect(css).not.toMatch(/var\(--f-num\)/);
    expect(rule('.logbook-time')).toMatch(/font-variant-numeric:\s*tabular-nums/);
  });

  it('has square pixel corners and no smooth blur', () => {
    expect(css).not.toMatch(/border-radius:\s*[1-9]/);
    expect(css).not.toMatch(/blur\(/);
  });
});
