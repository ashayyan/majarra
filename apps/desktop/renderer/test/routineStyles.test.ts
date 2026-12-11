import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

// Vitest blanks CSS imports, so the brand rules are checked on the stylesheet itself (as roomStyles).
const read = (path: string) => readFileSync(join(process.cwd(), path), 'utf8');
const css = read('src/styles/routines.css').replace(/\/\*[\s\S]*?\*\//g, '');
const rule = (selector: string) => {
  const at = css.indexOf(`${selector} {`);
  return at < 0 ? '' : css.slice(at, css.indexOf('}', at));
};

describe('P5-F4 routine styles (BRAND.md §5-§7)', () => {
  it('is loaded by the app', () => {
    expect(read('src/main.tsx')).toContain("import './styles/routines.css'");
  });

  it('uses logical sides only', () => {
    expect(css).not.toMatch(
      /\b(margin|padding|border)-(left|right)\b|(^|[\s;{])(left|right)\s*:|text-align:\s*(left|right)|float:\s*(left|right)/m,
    );
  });

  it('moves in steps, mirrors in RTL, and holds still under reduced motion', () => {
    const animations = [...css.matchAll(/animation:\s*([^;]+);/g)].map((m) => m[1] ?? '');
    expect(animations.length).toBeGreaterThan(0);
    for (const a of animations) expect(a === 'none' || /steps\(/.test(a), a).toBe(true);
    expect(css).not.toMatch(/transition:/);
    expect(rule("[dir='rtl'] .routine-mark")).toMatch(/scaleX\(-1\)/);
    expect(css).toMatch(/prefers-reduced-motion:\s*reduce[^]*\.routine-notice\s*{\s*animation:\s*none/);
  });

  it('keeps every notice reachable on a short window: the stack scrolls inside the window (P11-B2)', () => {
    const stack = rule('.app-notices');
    expect(stack).toMatch(/max-block-size:\s*calc\(100vh - /);
    expect(stack).toMatch(/overflow-y:\s*auto/);
  });

  it('gives its own controls the 4px gold focus ring', () => {
    expect(rule('.routine-advanced-toggle:focus-visible')).toMatch(/outline:\s*var\(--focus-width\) solid var\(--gold\)/);
  });

  it('dims a paused routine; gold is the one accent; pixels stay square', () => {
    expect(rule(".routine-mark[data-enabled='false']")).toMatch(/opacity/);
    expect(rule('.routine-example:hover')).toMatch(/var\(--gold\)/);
    expect(css).not.toMatch(/border-radius:\s*[1-9]/);
    expect(css).not.toMatch(/blur\(/);
    expect(css).not.toMatch(/#[0-9a-f]{3,8}\b/i);
  });
});
