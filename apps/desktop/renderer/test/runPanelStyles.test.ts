import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

// Vitest blanks CSS imports, so the brand rules are checked on the stylesheet itself.
const read = (path: string) => readFileSync(join(process.cwd(), path), 'utf8');
const css = read('src/styles/runpanel.css').replace(/\/\*[\s\S]*?\*\//g, '');

describe('UX-4 run panel styles (BRAND.md §4-§7)', () => {
  it('is loaded by the app', () => {
    expect(read('src/main.tsx')).toContain("import './styles/runpanel.css'");
  });

  it('moves only in steps, and not at all under reduced motion', () => {
    const animations = [...css.matchAll(/animation:\s*([^;]+);/g)].map((m) => m[1] ?? '');
    expect(animations.length).toBeGreaterThan(0);
    for (const a of animations) expect(a === 'none' || /steps\(/.test(a), a).toBe(true);
    expect(css).not.toMatch(/transition:/);
    expect(css).toMatch(/prefers-reduced-motion:\s*reduce[^]*animation:\s*none/);
  });

  it('never sets the pixel number font itself, so Jersey 10 stays on the shared 24/36 px classes', () => {
    expect(css).not.toMatch(/--f-num/);
    expect(css).not.toMatch(/Jersey/);
  });

  it('gives controls the 4px gold focus ring', () => {
    expect(css).toMatch(/\.run-panel \*:focus-visible[^{]*{\s*outline:\s*var\(--focus-width\) solid var\(--gold\)/);
  });

  it('has square pixel corners and no smooth blur', () => {
    expect(css).not.toMatch(/border-radius:\s*[1-9]/);
    expect(css).not.toMatch(/blur\(/);
  });
});
