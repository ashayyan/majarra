import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

// Vitest blanks CSS imports, so the brand rules are checked on the stylesheet itself.
const read = (path: string) => readFileSync(join(process.cwd(), path), 'utf8');
const css = read('src/styles/palette.css').replace(/\/\*[\s\S]*?\*\//g, '');
const rule = (selector: string) => {
  const at = css.indexOf(`${selector} {`);
  return at < 0 ? '' : css.slice(at, css.indexOf('}', at));
};

describe('UX-5 palette styles (BRAND.md §5-§7)', () => {
  it('is loaded by the app', () => {
    expect(read('src/main.tsx')).toContain("import './styles/palette.css'");
  });

  it('draws an icon for every kind of row', () => {
    const type = /export type PaletteIcon =([^;]+);/.exec(read('src/palette/CommandPalette.tsx'))?.[1] ?? '';
    const icons = [...type.matchAll(/'([a-z-]+)'/g)].map((m) => m[1]);
    expect(icons.length).toBeGreaterThan(10);
    const all = readdirSync(join(process.cwd(), 'src/styles')).map((file) => read(`src/styles/${file}`)).join('\n');
    expect(icons.filter((icon) => !all.includes(`.palette-icon[data-icon='${icon}']`))).toEqual([]);
  });

  it('uses logical sides only', () => {
    expect(css).not.toMatch(
      /\b(margin|padding|border)-(left|right)\b|(^|[\s;{])(left|right)\s*:|text-align:\s*(left|right)|float:\s*(left|right)/m,
    );
  });

  it('moves only in steps, and not at all under reduced motion', () => {
    const animations = [...css.matchAll(/animation:\s*([^;]+);/g)].map((m) => m[1] ?? '');
    expect(animations.length).toBeGreaterThan(0);
    for (const a of animations) expect(a === 'none' || /steps\(/.test(a), a).toBe(true);
    expect(css).not.toMatch(/transition:/);
    expect(css).toMatch(/prefers-reduced-motion:\s*reduce[^]*animation:\s*none/);
  });

  it('marks the active option in gold and gives the field the 4px gold focus ring', () => {
    expect(rule(".palette-option[aria-selected='true']::before")).toMatch(/background:\s*var\(--gold\)/);
    expect(rule('.palette-input:focus-visible')).toMatch(/outline:\s*var\(--focus-width\) solid var\(--gold\)/);
  });

  it('sets key caps in the UI font, not a pixel font (shared .keys kbd rule, STYLE.md §2)', () => {
    const shell = read('src/styles/shell.css');
    expect(shell).toMatch(/\.keys kbd\s*{[^}]*font:\s*400 12px\/18px var\(--f-body\)/);
  });

  it('has square pixel corners and no smooth blur', () => {
    expect(css).not.toMatch(/border-radius:\s*[1-9]/);
    expect(css).not.toMatch(/blur\(/);
  });
});
