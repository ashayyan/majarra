import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

// Vitest blanks CSS imports, so the brand and RTL rules are checked on the stylesheet itself (as jobStyles).
const read = (path: string) => readFileSync(join(process.cwd(), path), 'utf8');
const css = read('src/styles/askbar.css').replace(/\/\*[\s\S]*?\*\//g, '');
const rule = (selector: string) => {
  const at = css.indexOf(`${selector} {`);
  return at < 0 ? '' : css.slice(at, css.indexOf('}', at));
};

describe('P12-B1 ask bar styles', () => {
  it('is loaded by the app', () => {
    expect(read('src/main.tsx')).toContain("import './styles/askbar.css'");
  });

  it('uses logical sides only, so it mirrors in RTL, and no fixed widths', () => {
    expect(css).not.toMatch(
      /\b(margin|padding|border)-(left|right)\b|(^|[\s;{])(left|right)\s*:|text-align:\s*(left|right)|float:\s*(left|right)/m,
    );
    expect(css).not.toMatch(/(?:^|[\s;{])(?:min-)?width:/m);
    expect(rule('.ask-bar-input')).toMatch(/overflow-wrap:\s*anywhere/);
  });

  it('gives the box the 4px gold focus ring; tokens only, square pixels, nothing moves', () => {
    expect(rule('.ask-bar-input:focus-visible')).toMatch(/outline:\s*var\(--focus-width\) solid var\(--gold\)/);
    expect(css).not.toMatch(/#[0-9a-f]{3,8}\b/i);
    expect(css).not.toMatch(/border-radius:\s*[1-9]/);
    expect(css).not.toMatch(/transition:|animation:/);
  });
});

describe('run-error-messages: the state line', () => {
  it('wraps a long reason beside Open in Majarra instead of pushing it out at 360px', () => {
    expect(rule('.ask-bar-state')).toMatch(/min-inline-size:\s*0/);
    expect(rule('.ask-bar-state')).toMatch(/overflow-wrap:\s*anywhere/);
    expect(rule('.ask-bar-answer-head')).toMatch(/align-items:\s*(start|flex-start)/);
  });
});
