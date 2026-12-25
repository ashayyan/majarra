import { describe, expect, it } from 'vitest';
import { expectEasedMotion, expectLogicalSides, read, rulesOf, sheet } from './styleSheet';
import { LINE_ICONS } from '../src/icons/LineIcon';

const css = sheet('palette.css');
const rule = (selector: string) => rulesOf(css, selector);

describe('UX-5 palette styles', () => {
  it('is loaded by the app', () => {
    expect(read('src/main.tsx')).toContain("import './styles/palette.css'");
  });

  it('draws an icon for every kind of row', () => {
    const type = /export type PaletteIcon =([^;]+);/.exec(read('src/palette/CommandPalette.tsx'))?.[1] ?? '';
    const icons = [...type.matchAll(/'([a-z-]+)'/g)].map((m) => m[1]);
    expect(icons.length).toBeGreaterThan(10);
    const map = /const ICONS[^=]*= \{([^]*?)\};/.exec(read('src/palette/CommandPalette.tsx'))?.[1] ?? '';
    const drawn = new Map([...map.matchAll(/'?([a-z-]+)'?:\s*'([a-z-]+)'/gi)].map((m) => [m[1], m[2]]));
    expect(icons.filter((icon) => !LINE_ICONS.includes(drawn.get(icon) as never))).toEqual([]);
  });

  it('uses logical sides only', () => {
    expectLogicalSides(css);
  });

  it('eases in, and does not move at all under reduced motion', () => {
    expectEasedMotion(css);
    expect(sheet('app.css')).toMatch(/prefers-reduced-motion:\s*reduce[^]*animation:\s*none !important/);
  });

  it('fills the active option, and rings the field inside its own edge', () => {
    expect(rule(".palette-option[aria-selected='true']")).toMatch(/background:\s*var\(--pop-hover\)/);
    expect(rule('.palette-input:focus-visible')).toMatch(/outline:\s*var\(--focus-width\) solid var\(--ink\)/);
    expect(rule('.shortcuts-body:focus-visible')).toMatch(/outline:\s*var\(--focus-width\) solid var\(--ink\)/);
  });

  it('sets key caps in the UI font (shared .keys kbd rule)', () => {
    const caps = rulesOf(sheet('ui.css'), 'kbd') + rulesOf(sheet('ui.css'), '.keys kbd');
    expect(caps).toMatch(/font:[^;]*var\(--font\)/);
  });
});
