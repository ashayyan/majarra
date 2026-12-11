import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

// Vitest blanks CSS imports, so the brand rules are checked on the stylesheet itself (as memoryStyles).
const read = (path: string) => readFileSync(join(process.cwd(), path), 'utf8');
const css = read('src/styles/bots.css').replace(/\/\*[\s\S]*?\*\//g, '');
const rule = (selector: string) => {
  const at = css.indexOf(`${selector} {`);
  return at < 0 ? '' : css.slice(at, css.indexOf('}', at));
};

describe('P2-F2 bot editor styles (BRAND.md §5-§7)', () => {
  it('is loaded by the app', () => {
    expect(read('src/main.tsx')).toContain("import './styles/bots.css'");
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
    expect(rule("[dir='rtl'] .bot-hero-planet")).toMatch(/animation-name:\s*bot-arrive-rtl/);
    expect(rule(".bot-hero-planet[data-motion='still']")).toMatch(/animation:\s*none/);
    expect(css).toMatch(/prefers-reduced-motion:\s*reduce[^]*\.bot-hero-planet\s*{\s*animation:\s*none/);
  });

  it('gives every control the 4px gold focus ring', () => {
    for (const sel of [
      '.orbit-chat:focus-visible',
      '.planet-choice:focus-visible',
      '.chip:has(input:focus-visible)',
      '.bot-input:focus-visible',
    ]) {
      const at = css.indexOf(sel);
      expect(at, sel).toBeGreaterThanOrEqual(0);
      expect(css.slice(at, css.indexOf('}', at)), sel).toMatch(/outline:\s*var\(--focus-width\) solid var\(--gold\)/);
    }
  });

  it('marks choices in gold and keeps ember for Just do it and delete', () => {
    expect(rule(".planet-choice[aria-checked='true']")).toMatch(/var\(--gold\)/);
    expect(rule('.bot-warning')).toMatch(/var\(--ember\)/);
    expect(rule('.bot-delete')).toMatch(/color:\s*var\(--ember\)/);
  });

  it('has square pixel corners and no smooth blur', () => {
    expect(css).not.toMatch(/border-radius:\s*[1-9]/);
    expect(css).not.toMatch(/blur\(/);
  });
});
