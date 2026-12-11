import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

// Vitest blanks CSS imports, so the brand rules are checked on the stylesheet itself (as botStyles).
const read = (path: string) => readFileSync(join(process.cwd(), path), 'utf8');
const css = read('src/styles/rooms.css').replace(/\/\*[\s\S]*?\*\//g, '');
const rule = (selector: string) => {
  const at = css.indexOf(`${selector} {`);
  return at < 0 ? '' : css.slice(at, css.indexOf('}', at));
};

describe('P2-F2 room styles (BRAND.md §5-§7)', () => {
  it('is loaded by the app', () => {
    expect(read('src/main.tsx')).toContain("import './styles/rooms.css'");
  });

  it('uses logical sides only', () => {
    expect(css).not.toMatch(
      /\b(margin|padding|border)-(left|right)\b|(^|[\s;{])(left|right)\s*:|text-align:\s*(left|right)|float:\s*(left|right)/m,
    );
  });

  it('draws in steps, mirrors in RTL, and holds still under reduced motion', () => {
    const animations = [...css.matchAll(/animation:\s*([^;]+);/g)].map((m) => m[1] ?? '');
    expect(animations.length).toBeGreaterThan(0);
    for (const a of animations) expect(a === 'none' || /steps\(/.test(a), a).toBe(true);
    expect(css).not.toMatch(/transition:/);
    expect(rule("[dir='rtl'] .room-hero-sky")).toMatch(/animation-name:\s*room-draw-rtl/);
    expect(rule(".room-sheet[data-motion='still'] .room-hero-sky")).toMatch(/animation:\s*none/);
    expect(css).toMatch(/prefers-reduced-motion:\s*reduce[^]*\.room-hero-sky\s*{\s*animation:\s*none/);
  });

  it('gives every control the 4px gold focus ring', () => {
    for (const sel of ['.member-choice:has(input:focus-visible)', '.room-pick:focus-visible']) {
      expect(rule(sel), sel).toMatch(/outline:\s*var\(--focus-width\) solid var\(--gold\)/);
    }
  });

  it('marks picks, the lead and the active @option in gold; links are dotted pixels', () => {
    expect(rule('.member-choice[data-picked]')).toMatch(/var\(--gold\)/);
    expect(rule(".mention-option[aria-selected='true']")).toMatch(/var\(--gold\)/);
    expect(rule('.room-sky-link i')).toMatch(/inline-size:\s*var\(--dot\)/);
    expect(css).not.toMatch(/border-radius:\s*[1-9]/);
    expect(css).not.toMatch(/blur\(/);
  });
});
