import { describe, expect, it } from 'vitest';
import { expectFocusRing, expectLogicalSides, read, rulesOf, sheet } from './styleSheet';

const css = sheet('galaxy.css');

describe('P2-F1 galaxy styles', () => {
  it('is loaded by the app', () => {
    expect(read('src/main.tsx')).toContain("import './styles/galaxy.css'");
  });

  it('uses logical sides only', () => {
    expectLogicalSides(css);
  });

  it('runs no CSS loop or transition of its own: the orbit and comet step from one timeout', () => {
    expect(css).not.toMatch(/animation:|@keyframes|transition:/);
  });

  it('shows the focus on every control in the sky', () => {
    for (const sel of ['.galaxy-sun-button', '.galaxy-planet-button']) expectFocusRing(css, `${sel}:focus-visible`);
  });

  it('keeps a planet’s ring above the name under it', () => {
    const rule = rulesOf(css, '.galaxy-planet-button:focus-visible');
    const inset = Number(/outline-offset:\s*calc\(var\(--planet\) \* -([\d.]+)\)/.exec(rule)?.[1]);
    const words = Number(/inset-block-start:\s*(\d+)%/.exec(rulesOf(css, '.galaxy-words'))?.[1]) / 100;
    expect(1 - inset).toBeLessThanOrEqual(words);
    // Still outside the body, whose edge is at a sixth of the square.
    expect(inset).toBeLessThan(1 / 6);
  });

  it('tucks a bot’s mark against its planet, whose edge is a third of the square from the middle', () => {
    const rule = rulesOf(css, '.galaxy-badge');
    const [across, up] = ['inset-inline-start', 'inset-block-end'].map((side) => Number(new RegExp(`${side}:\\s*calc\\(50% \\+ var\\(--planet\\) \\* ([\\d.]+)`).exec(rule)?.[1]));
    expect(Math.hypot(across ?? 0, up ?? 0)).toBeCloseTo(1 / 3, 1);
  });

  it('paints no gradient of its own: light comes from the planets', () => {
    expect(css).not.toMatch(/gradient\(/);
  });
});
