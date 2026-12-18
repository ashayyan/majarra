import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

// Vitest blanks CSS imports, so the brand rules are checked on the stylesheet itself (as roomStyles).
const read = (path: string) => readFileSync(join(process.cwd(), path), 'utf8');
const css = read('src/styles/galaxy.css').replace(/\/\*[\s\S]*?\*\//g, '');

describe('P2-F1 galaxy styles (BRAND.md §5-§7)', () => {
  it('is loaded by the app', () => {
    expect(read('src/main.tsx')).toContain("import './styles/galaxy.css'");
  });

  it('uses logical sides only and mirrors the sky with --flip', () => {
    expect(css).not.toMatch(
      /\b(margin|padding|border)-(left|right)\b|(^|[\s;{])(left|right)\s*:|text-align:\s*(left|right)|float:\s*(left|right)/m,
    );
    expect(css).toMatch(/\.galaxy:dir\(rtl\)\s*{\s*--flip:\s*-1/);
  });

  it('leaves decorative animations to the motion sheet', () => {
    expect(css).not.toMatch(/animation:|@keyframes|transition:/);
    expect(css).toMatch(/\.galaxy-planet-art\s*{\s*pointer-events: none;/);
  });

  it('gives every control in the sky the 4px gold focus ring', () => {
    const at = css.indexOf('.galaxy-sun-button:focus-visible');
    const block = css.slice(at, css.indexOf('}', at));
    for (const sel of ['.galaxy-planet-button:focus-visible', '.galaxy-room:focus-visible', '.galaxy-menu-item:focus-visible']) {
      expect(block).toContain(sel);
    }
    expect(block).toMatch(/outline:\s*var\(--focus-width\) solid var\(--gold\)/);
  });

  it('uses cyan and coral radial atmosphere over the selected Abyss theme', () => {
    expect(css).toMatch(/radial-gradient\([^\n]+\bvar\(--accent\)/);
    expect(css).toMatch(/radial-gradient\([^\n]+\bvar\(--primary\)/);
    expect(css).toContain('var(--background)');
    expect(css).not.toContain('.galaxy-orbit');
  });
});
