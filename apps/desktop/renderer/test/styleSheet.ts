import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { expect } from 'vitest';

// Vitest blanks CSS imports, so the style rules are read from the stylesheet itself.
export const read = (path: string) => readFileSync(join(process.cwd(), path), 'utf8');

/** A stylesheet's text without its comments. */
export const sheet = (name: string) => read(name.includes('/') ? name : `src/styles/${name}`).replace(/\/\*[\s\S]*?\*\//g, '');

/** Every stylesheet of the app, by its path under src/. */
export const allSheets = (): [string, string][] =>
  (readdirSync(join(process.cwd(), 'src'), { recursive: true }) as string[])
    .map((p) => p.replace(/\\/g, '/'))
    .filter((p) => p.endsWith('.css'))
    .sort()
    .map((p) => [p, sheet(`src/${p}`)]);

/** The bodies of every rule that lists `selector` as one of its selectors, joined. */
export function rulesOf(css: string, selector: string): string {
  const want = selector.replace(/\s+/g, ' ');
  const bodies: string[] = [];
  for (const [, selectors = '', body = ''] of css.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    if (selectors.split(/,(?![^()]*\))/).some((s) => s.trim().replace(/\s+/g, ' ') === want)) bodies.push(body);
  }
  return bodies.join('\n');
}

export function expectLogicalSides(css: string, file = '') {
  expect(css, file).not.toMatch(
    /\b(margin|padding|border)-(left|right)\b|(^|[\s;{])(left|right)\s*:|text-align:\s*(left|right)|float:\s*(left|right)/m,
  );
}

/** Movement eases (tokens.css has the curves) or turns evenly; nothing jumps in steps. */
export function expectEasedMotion(css: string, file = '') {
  for (const [, value = ''] of css.matchAll(/(?:^|[\s;{])(?:animation|transition):\s*([^;]+);/g)) {
    expect(value, file).not.toMatch(/steps\(|cubic-bezier\(/);
    expect(value, file).toMatch(/^none\b|var\(--(?:ease|dur)-|\blinear\b|\bease-out\b/);
  }
}

/** The focus ring: 2px in the text colour. ui.css and app.css draw it for everything that has no rule of its own. */
export function expectFocusRing(css: string, selector: string) {
  expect(rulesOf(css, selector), selector).toMatch(/outline:\s*var\(--focus-width\) solid var\(--ink\)/);
}
