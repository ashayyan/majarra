import { readdirSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { allSheets, expectEasedMotion, expectLogicalSides, read, rulesOf, sheet } from './styleSheet';

// The look's rules, checked on every stylesheet at once: a new one is held to them the day it is added.
// Colours, type sizes and what sun yellow may mean: tokens.test.ts.
const sheets = allSheets();
const app = sheet('app.css');

describe('every stylesheet', () => {
  it('uses logical sides only', () => {
    for (const [file, css] of sheets) expectLogicalSides(css, file);
  });

  it('moves with the easing curves of tokens.css, never in steps', () => {
    for (const [file, css] of sheets) if (file !== 'styles/tokens.css') expectEasedMotion(css, file);
  });

  it('takes its corners from the tokens; a literal is a small detail or a full round', () => {
    for (const [file, css] of sheets) {
      if (file === 'styles/tokens.css' || file === 'styles/ui.css') continue;
      for (const [, radius = ''] of css.matchAll(/radius:\s*([^;]+);/g)) {
        for (const part of radius.split(/\s+(?![^(]*\))/)) expect(part, `${file}: ${radius}`).toMatch(/^(?:var\(--r-(?:small|row|card|composer)\)|inherit|0|[1-4]px|50%|999px)$/);
      }
    }
  });

  it('has no pixel art, no text in capitals and no decorative gradient', () => {
    for (const [file, css] of sheets) {
      expect(css, file).not.toMatch(/text-transform:\s*uppercase|font-variant(?:-caps)?:\s*(?:all-)?small-caps/);
      expect(css, file).not.toMatch(/image-rendering:\s*pixelated/);
      // Planets are drawn with light; a meter may fill with one hard stop. Nothing else is a gradient.
      if (file === 'planets/planets.css') continue;
      for (const [, fill = ''] of css.matchAll(/gradient\(([^;]+)\)/g)) expect(fill, file).toMatch(/var\(--share\)/);
    }
  });

  // The font's tabular figures slash the zero: "2026" and "$20.00" then read as code.
  it('keeps tabular figures to columns of numbers: a usage table, a data table, the lines and cells of a file', () => {
    expect(sheets.filter(([, css]) => /tabular-nums/.test(css)).map(([file]) => file).sort()).toEqual(['fileview/fileView.css', 'styles/usage.css', 'viz/viz.css']);
  });

  it('gives a shadow only to things that float', () => {
    for (const [file, css] of sheets) {
      if (file === 'styles/tokens.css' || file === 'planets/planets.css') continue;
      for (const [, shadow = ''] of css.matchAll(/box-shadow:\s*([^;]+);/g)) {
        expect(shadow, file).toMatch(/^(?:none|var\(--shadow-pop\)|inset 0 0 0 |0 0 0 )/);
      }
    }
  });

  it('is loaded by the app, tokens first, then what moves and the contrast themes last', () => {
    const main = read('src/main.tsx');
    const loaded = [...main.matchAll(/import '\.\/([^']+\.css)'/g)].map((m) => m[1]);
    expect(loaded[0]).toBe('styles/tokens.css');
    expect(loaded.slice(-2)).toEqual(['styles/motion.css', 'styles/contrast.css']);
    const own = sheets.map(([file]) => file).filter((file) => file.startsWith('styles/'));
    expect(own.filter((file) => !loaded.includes(file))).toEqual([]);
    expect(loaded.indexOf('styles/ui.css')).toBe(loaded.indexOf('styles/app.css') + 1);
  });
});

describe('a rule', () => {
  const files = readdirSync(join(process.cwd(), 'src'), { recursive: true, encoding: 'utf8' }).filter((f) => /\.tsx?$/.test(f));
  // Without comments: a name that is only spoken of styles nothing.
  const code = files.map((f) => read(`src/${f}`)).join('\n').replace(/\/\*[\s\S]*?\*\/|^\s*\/\/.*$/gm, '');

  it('has its class on something: a rule left behind by a rename styles nothing and says nothing', () => {
    // Neither role="switch" nor a switch statement is a class "switch": only the attributes that carry a class count.
    const worn = code.replace(/\s(?!\w*[cC]lass(?:Name)?=)[a-zA-Z][\w-]*="[^"]*"|\bswitch \(/g, '');
    // Written whole, or put together from a stem: `msg--${role}`.
    const named = new Set(worn.match(/(?<![\w-])[a-z][a-z0-9-]*(?![\w-])/g));
    const stems = [...worn.matchAll(/([a-z][a-z0-9-]*-)\$\{/g)].map((m) => m[1] ?? '');
    const OTHERS = ['xterm-viewport'];
    for (const [file, css] of sheets) {
      const classes = new Set([...css.matchAll(/\.([a-z][a-z0-9-]*)(?=[^{}]*\{)/g)].map((m) => m[1] ?? ''));
      expect([...classes].filter((c) => !named.has(c) && !OTHERS.includes(c) && !stems.some((stem) => c.startsWith(stem))), file).toEqual([]);
    }
  });

  it('asks only for data attributes that something sets', () => {
    const set = new Set(code.match(/\bdata-[a-z0-9-]+/g));
    for (const [, name = ''] of code.matchAll(/dataset\.(\w+)/g)) set.add(`data-${name.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`)}`);
    for (const [file, css] of sheets) {
      const asked = new Set([...css.matchAll(/\[(data-[a-z0-9-]+)/g)].map((m) => m[1] ?? ''));
      expect([...asked].filter((name) => !set.has(name)), file).toEqual([]);
    }
  });
});

describe('the pixel look is gone', () => {
  it('leaves no sprite, no pixelated image and no art colour behind', () => {
    const files = readdirSync(join(process.cwd(), 'src'), { recursive: true, encoding: 'utf8' }).filter((f) => /\.(?:tsx?|css)$/.test(f));
    expect(files.filter((f) => /sprite/i.test(f))).toEqual([]);
    for (const file of files) expect(read(`src/${file}`), file).not.toMatch(/image-rendering|--art-|sprite-planet|sprite-suhail|from '[^']*sprites/);
  });
});

describe('focus', () => {
  it('anything reached by keyboard gets the 2px ring in the text colour', () => {
    expect(rulesOf(app, ':focus-visible')).toMatch(/outline:\s*var\(--focus-width\) solid var\(--ink\);[^]*outline-offset:\s*2px/);
  });

  it('a control that hides its own ring shows the focus on what holds it', () => {
    const HELD: Readonly<Record<string, string>> = {
      '.chat-box:focus-visible': '.chat-composer:focus-within',
      '.plus-search-input': '.plus-search:focus-within',
      '.day-chart-days': '.day-chart-days:focus-visible > [data-at] > .day-chart-slot',
    };
    for (const [file, css] of sheets) {
      for (const [, selectors = '', body = ''] of css.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
        if (!/outline:\s*(?:none|0)\b/.test(body)) continue;
        for (const selector of selectors.split(/,(?![^()]*\))/).map((s) => s.trim())) {
          // Headings and dialogs take focus from the app, to say where you are; they are not controls.
          if (/title:focus$|dialog:focus$|tabindex='-1'/.test(selector)) continue;
          const holder = HELD[selector];
          expect(holder, `${file} ${selector} has no ring`).toBeDefined();
          expect(rulesOf(css, holder ?? ''), holder).toMatch(/outline:|box-shadow:\s*(?:inset )?0 0 0 (?:\d|var\(--focus-width\))/);
        }
      }
    }
  });
});

describe('reduced motion', () => {
  it('stops everything, by the system setting and by the one in the app', () => {
    expect(app).toMatch(/@media \(prefers-reduced-motion:\s*reduce\)\s*{[^]*\*[^]*animation:\s*none !important;\s*transition:\s*none !important/);
    expect(sheet('motion.css')).toMatch(/:root\[data-motion='still'\] \*[^{]*{\s*animation:\s*none !important;\s*transition:\s*none !important;/);
  });
});
