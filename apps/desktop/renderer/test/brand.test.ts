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

  it('uses the Ember faces — Readex Pro display, Plex body — bundled locally, never from a CDN', () => {
    for (const family of ['IBM Plex Sans Arabic', 'Readex Pro']) {
      expect(tokens).toContain(family);
    }
    for (const gone of ['Pixelify Sans', 'Jersey 10']) {
      expect(tokens).not.toContain(gone);
      expect(fonts).not.toContain(gone);
    }
    for (const src of [html, tokens, app, fonts]) {
      expect(src).not.toMatch(/fonts\.(googleapis|gstatic)\.com|cdn\./);
    }
    expect(fonts).toContain('@fontsource/ibm-plex-sans-arabic');
    expect(fonts).toContain('@fontsource-variable/readex-pro');
  });

  it('defines both themes with the Ember palette', () => {
    expect(tokens).toMatch(/\[data-theme='dark'\][^}]*--night:\s*#140E0B/i);
    expect(tokens).toMatch(/\[data-theme='light'\][^}]*--night:\s*#FBF1E8/i);
    expect(tokens).toMatch(/\[data-theme='dark'\][^}]*--control:\s*#997969/i);
    expect(tokens).toMatch(/\[data-theme='light'\][^}]*--control:\s*#8E6954/i);
    expect(tokens).toMatch(/--primary:\s*#FF6A1A/i);
    expect(tokens).toMatch(/--primary:\s*#B33C00/i);
    expect(tokens).toMatch(/--gold:\s*#FFC46B/i);
    expect(tokens).toMatch(/--gold:\s*#8C4505/i);
  });

  it('uses only logical properties for direction-sensitive layout', () => {
    const physical = /\b(margin|padding|border)-(left|right)\b|(^|[\s;{])(left|right)\s*:|text-align:\s*(left|right)|float:\s*(left|right)/m;
    expect(tokens).not.toMatch(physical);
    expect(app).not.toMatch(physical);
    expect(shell).not.toMatch(physical);
  });

  it('sizes display numbers large: main clearly above secondary, both in the display face', () => {
    const ruleOf = (selector: string) =>
      app.match(new RegExp(`${selector.replace('.', '\\.')}\\s*{[^}]*}`))?.[0] ?? '';
    expect(ruleOf('.num-display')).toMatch(/var\(--f-display\)/);
    const sizeOf = (selector: string) => Number(ruleOf(selector).match(/font-size:\s*(\d+)px/)?.[1]);
    expect(sizeOf('.num-display--main')).toBeGreaterThanOrEqual(30);
    expect(sizeOf('.num-display--secondary')).toBeGreaterThanOrEqual(18);
    expect(sizeOf('.num-display--main')).toBeGreaterThan(sizeOf('.num-display--secondary'));
  });

  it('keeps display numerals tabular, so ledger figures align', () => {
    const rules = [app, shell].flatMap((css) => css.match(/\.num-display[\w-]*\s*{[^}]*}/g) ?? []);
    expect(rules.length).toBeGreaterThan(0);
    expect(rules.some((r) => /tabular-nums/.test(r))).toBe(true);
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
