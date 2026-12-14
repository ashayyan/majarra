import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

// Read sources from disk: Vitest blanks CSS imports, so ?raw would hide the real rules.
const read = (p: string) => readFileSync(new URL(p, import.meta.url), 'utf8');
const tokens = read('../src/styles/tokens.css');
const app = read('../src/styles/app.css');
const shell = read('../src/styles/shell.css');
const html = read('../index.html');
const fonts = read('../src/fonts.ts');

describe('brand and RTL rules (STYLE.md §1–§3)', () => {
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

  it('defines both themes with the STYLE.md v2 palette', () => {
    expect(tokens).toMatch(/\[data-theme='dark'\][^}]*--night:\s*#0D0E14/i);
    expect(tokens).toMatch(/\[data-theme='light'\][^}]*--night:\s*#F8F5EE/i);
    expect(tokens).toMatch(/\[data-theme='dark'\][^}]*--control:\s*#70758A/i);
    expect(tokens).toMatch(/\[data-theme='light'\][^}]*--control:\s*#7A756B/i);
    expect(tokens).toMatch(/--gold:\s*#E8B04B/i);
    expect(tokens).toMatch(/--gold:\s*#8A5A00/i);
  });

  it('uses only logical properties for direction-sensitive layout', () => {
    const physical = /\b(margin|padding|border)-(left|right)\b|(^|[\s;{])(left|right)\s*:|text-align:\s*(left|right)|float:\s*(left|right)/m;
    expect(tokens).not.toMatch(physical);
    expect(app).not.toMatch(physical);
    expect(shell).not.toMatch(physical);
  });

  it('sizes pixel numbers 36px main and 24px secondary (BRAND.md §4, CI run 48476064589)', () => {
    const sizeOf = (selector: string) => {
      const rule = app.match(new RegExp(`${selector.replace('.', '\\.')}\\s*{[^}]*}`))?.[0] ?? '';
      return Number(rule.match(/font-size:\s*(\d+)px/)?.[1]);
    };
    expect(sizeOf('.num-pixel--main')).toBe(36);
    expect(sizeOf('.num-pixel--secondary')).toBe(24);
  });

  it('never sets digits under 24px in a pixel font', () => {
    const rules = [app, shell].flatMap((css) => css.match(/\.num-pixel[\w-]*\s*{[^}]*}/g) ?? []);
    expect(rules.length).toBeGreaterThan(0);
    for (const rule of rules) {
      for (const m of rule.matchAll(/font-size:\s*(\d+)px/g)) {
        expect(Number(m[1]), rule).toBeGreaterThanOrEqual(24);
      }
    }
  });

  it('stops animation for reduced motion', () => {
    expect(app).toMatch(/prefers-reduced-motion:\s*reduce/);
  });
});

describe('review fixes from QA screenshots on #9', () => {
  const rule = (selector: string) => {
    const at = app.indexOf(selector + ' {');
    return at < 0 ? '' : app.slice(at, app.indexOf('}', at));
  };
  it('KPI label is at least 14px, readable in Arabic', () => {
    const size = Number(/font-size:\s*(\d+)px/.exec(rule('.kpi-label'))?.[1] ?? 0);
    expect(size).toBeGreaterThanOrEqual(14);
  });
  it('theme toggle looks different when it is on', () => {
    expect(rule(".btn[aria-pressed='true']")).toMatch(/box-shadow:[^;]*var\(--gold\)/);
  });
});
