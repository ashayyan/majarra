import { describe, expect, it } from 'vitest';
import { expectFocusRing, read, rulesOf, sheet } from './styleSheet';

const css = sheet('runpanel.css');

describe('UX-4 run panel styles', () => {
  it('is loaded by the app', () => {
    expect(read('src/main.tsx')).toContain("import './styles/runpanel.css'");
  });

  it('moves only by the ring of the step under way, and that rests under reduced motion', () => {
    expect(css).not.toMatch(/animation|transition/);
    const motion = sheet('motion.css');
    expect(motion).toMatch(/prefers-reduced-motion:\s*no-preference[^]*:root:not\(\[data-motion='still'\]\) \.work-mark-arc\s*{\s*animation:/);
    expect(motion).not.toMatch(/(?:^|})\s*\.work-mark-arc\s*{[^}]*animation:/);
  });

  it('has no card in it: the panel is the frame, and steps are lines', () => {
    for (const part of ['.run-panel', '.run-usage dl', '.run-turns', '.run-step']) expect(rulesOf(css, part), part).not.toMatch(/background|border/);
  });

  it('shows the focus on everything in the panel', () => {
    expectFocusRing(css, '.run-panel *:focus-visible');
  });
});
