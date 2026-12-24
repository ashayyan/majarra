import { describe, expect, it } from 'vitest';
import { expectFocusRing, expectLogicalSides, read, sheet } from './styleSheet';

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
    for (const sel of ['.galaxy-sun-button', '.galaxy-planet-button', '.galaxy-room', '.galaxy-menu-item']) expectFocusRing(css, `${sel}:focus-visible`);
  });

  it('paints no gradient of its own: light comes from the planets', () => {
    expect(css).not.toMatch(/gradient\(/);
  });
});
