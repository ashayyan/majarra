import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

// Vitest blanks CSS imports, so the brand rules are checked on the stylesheet itself (as memoryStyles).
const read = (path: string) => readFileSync(join(process.cwd(), path), 'utf8');
const css = read('src/styles/onboarding.css').replace(/\/\*[\s\S]*?\*\//g, '');

describe('P5-F2 welcome styles (BRAND.md §5-§7)', () => {
  it('is loaded by the app', () => {
    expect(read('src/main.tsx')).toContain("import './styles/onboarding.css'");
  });

  it('uses logical sides only', () => {
    expect(css).not.toMatch(
      /\b(margin|padding|border)-(left|right)\b|(^|[\s;{])(left|right)\s*:|text-align:\s*(left|right)|float:\s*(left|right)/m,
    );
  });

  it('moves only in steps, only transform, and holds still under reduced motion and the app setting', () => {
    const moves = [...css.matchAll(/(animation|transition):\s*([^;]+);/g)].map((m) => m[2] ?? '');
    expect(moves.length).toBeGreaterThan(0);
    for (const m of moves) expect(m === 'none' || /steps\(/.test(m), m).toBe(true);
    for (const m of css.matchAll(/transition:\s*([^;]+);/g)) expect(m[1]).toMatch(/^(none|transform )/);
    expect(css).toMatch(/prefers-reduced-motion:\s*reduce[^]*\.onb-star[^{]*{\s*animation:\s*none;\s*transition:\s*none/);
    expect(css).toMatch(/\.onb\[data-motion='still'\] \.onb-star/);
  });

  it('mirrors the narrow sky walk in RTL', () => {
    expect(css).toMatch(/\[dir='rtl'\] \.onb-sky\s*{\s*--flow:\s*-1/);
  });

  it('gives its controls the 4px gold focus ring and sits under the editor and memory sheets', () => {
    expect(css).toMatch(/\.onb-skip:focus-visible[^{]*{\s*outline:\s*var\(--focus-width\) solid var\(--gold\)/);
    const z = Number(/\.onb-layer\s*{[^}]*z-index:\s*(\d+)/.exec(css)?.[1]);
    expect(z).toBeGreaterThan(0);
    expect(z).toBeLessThan(20);
  });
});
