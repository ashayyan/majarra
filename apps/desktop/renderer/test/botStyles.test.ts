import { describe, expect, it } from 'vitest';
import { expectEasedMotion, expectFocusRing, expectLogicalSides, read, rulesOf, sheet } from './styleSheet';

const css = sheet('bots.css');
const rule = (selector: string) => rulesOf(css, selector);

describe('P2-F2 bot editor styles', () => {
  it('is loaded by the app', () => {
    expect(read('src/main.tsx')).toContain("import './styles/bots.css'");
  });

  it('uses logical sides only', () => {
    expectLogicalSides(css);
  });

  it('eases in, and holds still under reduced motion', () => {
    expect(rule('.bot-hero-planet')).toMatch(/animation:\s*bot-arrive/);
    expectEasedMotion(css);
    expect(rule(".bot-hero-planet[data-motion='still']")).toMatch(/animation:\s*none/);
    expect(css).toMatch(/prefers-reduced-motion:\s*reduce[^]*\.bot-hero-planet\s*{\s*animation:\s*none/);
  });

  it('shows the focus on every kind of choice', () => {
    for (const sel of ['.planet-choice:focus-visible', '.approval-choice:has(input:focus-visible)', '.bot-describe-input:focus-visible']) expectFocusRing(css, sel);
    expectFocusRing(sheet('ui.css'), '.chip:has(input:focus-visible)');
  });

  it('marks the chosen planet with a fill, and keeps red for Just do it and delete', () => {
    expect(rule(".planet-choice[aria-checked='true']")).toMatch(/background:\s*var\(--hover\)/);
    expect(rule('.bot-warning')).toMatch(/var\(--bad\)/);
    expect(rule('.bot-delete')).toMatch(/color:\s*var\(--bad\)/);
  });
});
