import { describe, expect, it } from 'vitest';
import { expectEasedMotion, expectFocusRing, expectLogicalSides, read, sheet } from './styleSheet';

const css = sheet('onboarding.css');

describe('P5-F2 welcome styles', () => {
  it('is loaded by the app', () => {
    expect(read('src/main.tsx')).toContain("import './styles/onboarding.css'");
  });

  it('uses logical sides only', () => {
    expectLogicalSides(css);
  });

  it('eases, moves only transform, and holds still under reduced motion and the app setting', () => {
    const moves = [...css.matchAll(/(animation|transition):\s*([^;]+);/g)].map((m) => m[2] ?? '');
    expect(moves.length).toBeGreaterThan(0);
    expectEasedMotion(css);
    for (const m of css.matchAll(/transition:\s*([^;]+);/g)) expect(m[1]).toMatch(/^(none|transform )/);
    expect(css).toMatch(/prefers-reduced-motion:\s*reduce[^]*\.onb-star[^{]*{\s*animation:\s*none;\s*transition:\s*none/);
    expect(css).toMatch(/\.onb\[data-motion='still'\] \.onb-star/);
  });

  it('shows the focus on its controls and sits under the editor and memory sheets', () => {
    for (const sel of ['.onb-skip', '.onb-rename', '.onb-memory']) expectFocusRing(css, `${sel}:focus-visible`);
    const z = Number(/\.onb-layer\s*{[^}]*z-index:\s*(\d+)/.exec(css)?.[1]);
    expect(z).toBeGreaterThan(0);
    expect(z).toBeLessThan(20);
  });
});
