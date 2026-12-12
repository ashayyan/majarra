import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

// Vitest blanks CSS imports, so the brand and 360 px rules are checked on the stylesheet itself (as routineStyles).
const read = (path: string) => readFileSync(join(process.cwd(), path), 'utf8');
const css = read('src/styles/jobs.css').replace(/\/\*[\s\S]*?\*\//g, '');
const rule = (selector: string) => {
  const at = css.indexOf(`${selector} {`);
  return at < 0 ? '' : css.slice(at, css.indexOf('}', at));
};

describe('P11-F1 job panel styles', () => {
  it('is loaded by the app', () => {
    expect(read('src/main.tsx')).toContain("import './styles/jobs.css'");
  });

  it('uses logical sides only, so it mirrors in RTL', () => {
    expect(css).not.toMatch(
      /\b(margin|padding|border)-(left|right)\b|(^|[\s;{])(left|right)\s*:|text-align:\s*(left|right)|float:\s*(left|right)/m,
    );
  });

  it('fits 360 px: nothing has a fixed width past the window, and bot text wraps anywhere', () => {
    for (const [, n] of css.matchAll(/(?:min-)?inline-size:\s*(\d+)px/g)) expect(Number(n)).toBeLessThanOrEqual(328);
    expect(css).not.toMatch(/(?:^|[\s;{])(?:min-)?width:/m);
    for (const selector of ['.job-goal', '.job-item-title', '.job-prepared-text', '.job-helper-name']) {
      expect(rule(selector) || css.slice(css.indexOf(selector))).toMatch(/overflow-wrap:\s*anywhere/);
    }
    expect(rule('.job-item')).toMatch(/minmax\(0, 1fr\)/);
    expect(rule('.job-head')).toMatch(/flex-wrap:\s*wrap/);
    expect(rule('.job-actions')).toMatch(/flex-wrap:\s*wrap/);
    expect(rule('.job-helper')).toMatch(/flex-wrap:\s*wrap/);
  });

  it('gives its fields the 4px gold focus ring; tokens only, square pixels', () => {
    expect(rule('.job-input:focus-visible')).toMatch(/outline:\s*var\(--focus-width\) solid var\(--gold\)/);
    expect(css).not.toMatch(/#[0-9a-f]{3,8}\b/i);
    expect(css).not.toMatch(/border-radius:\s*[1-9]/);
    expect(css).not.toMatch(/transition:/);
  });
});
