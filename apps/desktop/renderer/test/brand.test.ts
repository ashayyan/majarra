import { readdirSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { allSheets, read, rulesOf, sheet } from './styleSheet';

// What holds for the whole app's face. The colours and type sizes: tokens.test.ts; the stylesheets' rules:
// styleRules.test.ts.
const tokens = sheet('tokens.css');
const app = sheet('app.css');
const html = read('index.html');
const fonts = read('src/fonts.ts');

describe('the face of the app', () => {
  it('index.html is English and left to right', () => {
    expect(html).toMatch(/<html[^>]*lang="en"/);
    expect(html).toMatch(/<html[^>]*dir="ltr"/);
  });

  it('uses two fonts, Mona Sans and JetBrains Mono, bundled locally and never from a CDN', () => {
    expect(rulesOf(tokens, ':root')).toMatch(/--font:\s*['"]Mona Sans Variable['"]/);
    expect(rulesOf(tokens, ':root')).toMatch(/--mono:\s*['"]JetBrains Mono Variable['"]/);
    for (const src of [html, tokens, app, fonts]) expect(src).not.toMatch(/fonts\.(googleapis|gstatic)\.com|cdn\./);
    const bundled = [...fonts.matchAll(/@fontsource[\w-]*\/[\w-]+/g)].map(([name]) => name);
    expect(new Set(bundled)).toEqual(new Set(['@fontsource-variable/mona-sans', '@fontsource-variable/jetbrains-mono']));
    for (const [file, css] of allSheets()) expect(css, file).not.toMatch(/IBM Plex|Readex|Pixelify|Jersey/);
  });

  it('names both fonts and their licence in the third-party notices', () => {
    const notices = read('../../../THIRD_PARTY_NOTICES.md');
    for (const name of ['mona-sans', 'jetbrains-mono']) expect(notices).toMatch(new RegExp(`@fontsource-variable/${name}[^\\n]*OFL-1\\.1`));
    expect(notices.match(/SIL OPEN FONT LICENSE Version 1\.1/g)?.length).toBeGreaterThanOrEqual(2);
    expect(notices).not.toMatch(/ibm-plex|readex|pixelify|jersey-10/i);
  });

  it('is written down as it is: every value in the tables of docs/STYLE.md is the token itself', () => {
    const rows = [...read('../../../docs/STYLE.md').matchAll(/^\| `(--[\w-]+)` \| (#[0-9a-f]+|[\d.]+px) \|/gm)];
    expect(rows.length).toBeGreaterThanOrEqual(20);
    for (const [, name, value] of rows) expect(tokens, name).toMatch(new RegExp(`${name}:\\s*${value};`));
  });

  it('sets the large figure at 32px and the ones beside it at 22px', () => {
    const ui = sheet('ui.css');
    const size = (selector: string) => {
      const token = /font(?:-size)?:[^;]*var\((--t-[\w-]+)\)/.exec(rulesOf(ui, selector))?.[1] ?? '';
      return Number(new RegExp(`${token}:\\s*(\\d+)px`).exec(tokens)?.[1]);
    };
    expect(size('.figure-main')).toBe(32);
    expect(size('.figure')).toBe(22);
  });

  it('writes its copy without middle dots, and without dashes between words', () => {
    const copy = Object.entries(JSON.parse(read('src/i18n/en.json')) as Record<string, string>);
    expect(copy.length).toBeGreaterThan(1000);
    // A lone dash is the mark for "no value", not punctuation.
    expect(copy.filter(([, words]) => words !== '\u2014' && /[\u00b7\u2014]/.test(words)).map(([key]) => key)).toEqual([]);
    // Nor put between words by the code. The mock bridge writes what bots and other apps say.
    const code = readdirSync(join(process.cwd(), 'src'), { recursive: true, encoding: 'utf8' }).filter((f) => /\.tsx?$/.test(f) && !f.endsWith('mockBridge.ts'));
    expect(code.filter((file) => /(['"`]) [\u00b7\u2014] \1/.test(read(`src/${file}`)))).toEqual([]);
  });
});
