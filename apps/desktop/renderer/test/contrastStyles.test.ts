import { describe, expect, it } from 'vitest';
import { read, rulesOf, sheet } from './styleSheet';

// Windows contrast themes take every fill away: styles/contrast.css draws an edge in its place.
const css = sheet('contrast.css');

/** The bodies of the rules that reach `part` through a `:root :is(...)` list. */
const reaching = (part: string) =>
  [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)]
    .filter(([, selectors = '']) => selectors.split(/[,()]/).some((s) => s.trim() === part))
    .map(([, , body = '']) => body)
    .join('\n');

describe('in a Windows contrast theme', () => {
  it('is loaded after every other stylesheet of the app', () => {
    const imports = [...read('src/main.tsx').matchAll(/import '\.\/styles\/([^']+)'/g)].map(([, file]) => file);
    expect(imports.at(-1)).toBe('contrast.css');
  });

  it('uses the colours of the theme only', () => {
    for (const [, value = ''] of css.matchAll(/:\s*([^;{}]+);/g)) expect(value).not.toMatch(/#|rgb|hsl|oklab|oklch|var\(/);
    expect(rulesOf(css, ':root')).toMatch(/--ink:\s*CanvasText/);
  });

  it('gives an edge to what only a fill set apart', () => {
    for (const part of ['.approval-card', '.approval-command', '.msg--user', '.result-card', '.sheet', '.app-notices', '.todo-card', '.clarify-card', '.job-ask', '.god-bar', '.pc-bar']) {
      expect(reaching(part), part).toMatch(/border:\s*1px solid CanvasText/);
    }
  });

  it('marks what is chosen, pressed or on with the highlight', () => {
    for (const part of [".btn[aria-pressed='true']", "[role='tab'][aria-selected='true']", ".planet-choice[aria-checked='true']", ".thread-pick[aria-current='true']", ".palette-option[aria-selected='true']"]) {
      expect(reaching(part), part).toMatch(/outline:\s*2px solid Highlight/);
    }
  });

  it('draws how much is used', () => {
    for (const part of ['.bar', '.usage-share-bar']) expect(reaching(part), part).toMatch(/border:\s*1px solid GrayText[^]*background:\s*CanvasText/);
  });
});
