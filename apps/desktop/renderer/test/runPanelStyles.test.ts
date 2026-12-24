import { describe, expect, it } from 'vitest';
import { expectEasedMotion, expectFocusRing, read, sheet } from './styleSheet';

const css = sheet('runpanel.css');

describe('UX-4 run panel styles', () => {
  it('is loaded by the app', () => {
    expect(read('src/main.tsx')).toContain("import './styles/runpanel.css'");
  });

  it('eases, and does not move at all under reduced motion', () => {
    expect(css).toMatch(/animation:/);
    expectEasedMotion(css);
    expect(css).toMatch(/prefers-reduced-motion:\s*reduce[^]*animation:\s*none/);
  });

  it('shows the focus on everything in the panel, the strip and the drawer', () => {
    for (const place of ['.run-panel', '.run-strip', '.run-drawer']) expectFocusRing(css, `${place} *:focus-visible`);
  });
});
