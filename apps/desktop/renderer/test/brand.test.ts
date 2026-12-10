import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

// Read sources from disk: Vitest blanks CSS imports, so ?raw would hide the real rules.
const read = (p: string) => readFileSync(new URL(p, import.meta.url), 'utf8');
const tokens = read('../src/styles/tokens.css');
const app = read('../src/styles/app.css');
const html = read('../index.html');
const fonts = read('../src/fonts.ts');

describe('brand and RTL rules (BRAND.md §3, §4, §7)', () => {
  it('index.html is Arabic and right to left', () => {
    expect(html).toMatch(/<html[^>]*lang="ar"/);
    expect(html).toMatch(/<html[^>]*dir="rtl"/);
  });

  it('uses the four brand fonts, bundled locally, never from a CDN', () => {
    for (const family of ['IBM Plex Sans Arabic', 'Readex Pro', 'Pixelify Sans', 'Jersey 10']) {
      expect(tokens).toContain(family);
    }
    for (const src of [html, tokens, app, fonts]) {
      expect(src).not.toMatch(/fonts\.(googleapis|gstatic)\.com|cdn\./);
    }
    expect(fonts).toContain('@fontsource/ibm-plex-sans-arabic');
    expect(fonts).toContain('@fontsource/jersey-10');
  });

  it('defines both themes with the BRAND.md palette', () => {
    expect(tokens).toMatch(/\[data-theme='dark'\][^}]*--night:\s*#0B0A1A/i);
    expect(tokens).toMatch(/\[data-theme='light'\][^}]*--night:\s*#F7EFDF/i);
    expect(tokens).toMatch(/--gold:\s*#E8B04B/i);
    expect(tokens).toMatch(/--gold:\s*#8A5A00/i);
  });

  it('uses only logical properties for direction-sensitive layout', () => {
    const physical = /\b(margin|padding|border)-(left|right)\b|(^|[\s;{])(left|right)\s*:|text-align:\s*(left|right)|float:\s*(left|right)/m;
    expect(tokens).not.toMatch(physical);
    expect(app).not.toMatch(physical);
  });

  it('never sets digits under 24px in a pixel font', () => {
    const rule = app.match(/\.num-pixel\s*{[^}]*}/)?.[0] ?? '';
    const size = Number(rule.match(/font-size:\s*(\d+)px/)?.[1]);
    expect(size).toBeGreaterThanOrEqual(24);
  });

  it('stops animation for reduced motion', () => {
    expect(app).toMatch(/prefers-reduced-motion:\s*reduce/);
  });
});
