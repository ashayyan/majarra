import { describe, expect, it } from 'vitest';
import { expectEasedMotion, expectLogicalSides, read, sheet } from './styleSheet';

const css = sheet('onboarding.css');

describe('P5-F2 welcome styles', () => {
  it('is loaded by the app', () => {
    expect(read('src/main.tsx')).toContain("import './styles/onboarding.css'");
  });

  it('uses logical sides only', () => {
    expectLogicalSides(css);
  });

  it('eases, moves only transform and opacity, and holds still under reduced motion and the app setting', () => {
    const moves = [...css.matchAll(/(animation|transition):\s*([^;]+);/g)].map((m) => m[2] ?? '');
    expect(moves.length).toBeGreaterThan(0);
    expectEasedMotion(css);
    for (const m of css.matchAll(/transition:\s*([^;]+);/g)) expect(m[1]).toMatch(/^(none|transform )/);
    // Everything that moves sits inside the query, and under a root that is not told to hold still.
    const outside = css.slice(0, css.indexOf('@media (prefers-reduced-motion: no-preference)'));
    expect(outside).not.toMatch(/(animation|transition):/);
    expect(css).toMatch(/:root:not\(\[data-motion='still'\]\) \.onb-planet/);
    for (const [, frames = ''] of css.matchAll(/@keyframes[^{]*{((?:[^{}]*{[^{}]*})*)\s*}/g)) {
      expect(frames.replace(/(opacity|transform|scale|translate):[^;]+;/g, '')).not.toMatch(/[a-z-]+:/);
    }
  });

  it('leaves the focus ring of its controls to the kit, and sits under the editor and memory sheets', () => {
    expect(css).not.toMatch(/outline:\s*none(?![^}]*}\s*$)/m);
    const z = Number(/\.onb-layer\s*{[^}]*z-index:\s*(\d+)/.exec(css)?.[1]);
    expect(z).toBeGreaterThan(0);
    expect(z).toBeLessThan(20);
  });
});
