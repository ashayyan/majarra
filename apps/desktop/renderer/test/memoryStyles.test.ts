import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

// Vitest blanks CSS imports, so the brand rules are checked on the stylesheet itself (as paletteStyles).
const read = (path: string) => readFileSync(join(process.cwd(), path), 'utf8');
const css = read('src/styles/memory.css').replace(/\/\*[\s\S]*?\*\//g, '');
const rule = (selector: string) => {
  const at = css.indexOf(`${selector} {`);
  return at < 0 ? '' : css.slice(at, css.indexOf('}', at));
};

describe('P2-F3 memory panel styles (BRAND.md §5-§7)', () => {
  it('is loaded by the app', () => {
    expect(read('src/main.tsx')).toContain("import './styles/memory.css'");
  });

  it('uses logical sides only', () => {
    expect(css).not.toMatch(
      /\b(margin|padding|border)-(left|right)\b|(^|[\s;{])(left|right)\s*:|text-align:\s*(left|right)|float:\s*(left|right)/m,
    );
  });

  it('moves only in steps, mirrors in RTL, and holds still under reduced motion', () => {
    const animations = [...css.matchAll(/animation:\s*([^;]+);/g)].map((m) => m[1] ?? '');
    expect(animations.length).toBeGreaterThan(0);
    for (const a of animations) expect(a === 'none' || /steps\(/.test(a), a).toBe(true);
    expect(css).not.toMatch(/transition:/);
    expect(rule("[dir='rtl'] .memory-sheet")).toMatch(/animation-name:\s*memory-in-rtl/);
    expect(rule(".memory-sheet[data-motion='still']")).toMatch(/animation:\s*none/);
    expect(css).toMatch(/prefers-reduced-motion:\s*reduce[^]*\.memory-sheet\s*{\s*animation:\s*none/);
  });

  it('gives every control the 4px gold focus ring', () => {
    for (const sel of [
      '.rail-sun--button:focus-visible',
      '.scope-tab:focus-visible',
      '.memory-input:focus-visible',
      '.memory-check input:focus-visible',
    ]) {
      expect(rule(sel), sel).toMatch(/outline:\s*var\(--focus-width\) solid var\(--gold\)/);
    }
  });

  it('marks the chosen scope in gold and keeps ember for the forget question', () => {
    expect(rule(".scope-tab[aria-selected='true']")).toMatch(/var\(--gold\)/);
    expect(rule('.fact-forget')).toMatch(/var\(--ember\)/);
    // UX-11: the filled ember kind lives with the other button kinds in app.css.
    const app = read('src/styles/app.css');
    expect(app.slice(app.indexOf('.btn-ember {'))).toMatch(/^[^}]*background:\s*var\(--ember\)/);
  });

  it('has square pixel corners and no smooth blur', () => {
    expect(css).not.toMatch(/border-radius:\s*[1-9]/);
    expect(css).not.toMatch(/blur\(/);
  });
});
