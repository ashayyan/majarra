import { readFileSync, readdirSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { describe, expect, it } from 'vitest';
import { apart, contrast, lightnessAndChroma } from './colour';

// The living planets design: a quiet grey interface, one place for raw colours, and text that
// anyone can read. Vitest blanks CSS imports, so the files are read from disk.
const SRC = join(process.cwd(), 'src');
const strip = (css: string) => css.replace(/\/\*[\s\S]*?\*\//g, '');
const tokens = strip(readFileSync(join(SRC, 'styles/tokens.css'), 'utf8'));

function files(dir: string, ends: RegExp): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    return entry.isDirectory() ? files(path, ends) : ends.test(entry.name) ? [path] : [];
  });
}
const name = (path: string) => relative(SRC, path).split(sep).join('/');
const sheets = files(SRC, /\.css$/).map((path) => [name(path), strip(readFileSync(path, 'utf8'))] as const);

/** The value of a token on :root (the first one: the touch rule comes later). */
const value = (token: string): string => {
  const at = new RegExp(`${token}:\\s*([^;]+);`).exec(tokens)?.[1];
  if (!at) throw new Error(`${token} is not in tokens.css`);
  return at.trim();
};

const SURFACES = ['--side', '--bg', '--raise', '--hover'] as const;
const FLOATING = ['--pop', '--pop-hover'] as const;

describe('contrast', () => {
  it.each(['--ink', '--ink-2', '--mute', '--sun', '--bad', '--add'])('%s reads at 4.5:1 or better on all four surfaces', (text) => {
    for (const surface of SURFACES) expect(contrast(value(text), value(surface)), surface).toBeGreaterThanOrEqual(4.5);
  });

  it.each(['--ink', '--ink-2', '--mute', '--bad'])('%s reads at 4.5:1 or better on a menu, and the menu row under the pointer', (text) => {
    for (const surface of FLOATING) expect(contrast(value(text), value(surface)), surface).toBeGreaterThanOrEqual(4.5);
  });

  it.each(['--code-word', '--code-text', '--code-number', '--code-name', '--mute', '--add', '--bad'])('%s reads at 4.5:1 or better in code', (text) => {
    for (const surface of ['--bg', '--raise']) expect(contrast(value(text), value(surface)), surface).toBeGreaterThanOrEqual(4.5);
  });

  it('no colour in code is taken for "needs you" or "failed"', () => {
    for (const text of ['--code-word', '--code-text', '--code-number', '--code-name']) for (const meaning of ['--sun', '--bad']) expect(apart(value(text), value(meaning)), `${text} ${meaning}`).toBeGreaterThanOrEqual(9);
  });

  it('control edges show at 3:1 or better on all four surfaces', () => {
    for (const surface of SURFACES) expect(contrast(value('--control'), value(surface)), surface).toBeGreaterThanOrEqual(3);
  });

  it('buttons read in every state, and so does the approval', () => {
    for (const fill of ['--ink', '--ink-press', '--bad']) expect(contrast(value('--on-ink'), value(fill)), fill).toBeGreaterThanOrEqual(4.5);
    for (const text of ['--ink', '--bad']) expect(contrast(value(text), value('--press')), text).toBeGreaterThanOrEqual(4.5);
    for (const text of ['--ink', '--ink-2', '--sun']) expect(contrast(value(text), value('--sun-wash')), text).toBeGreaterThanOrEqual(4.5);
  });
});

describe('chart colours', () => {
  const COLOURS = [1, 2, 3, 4, 5, 6].map((n) => value(`--c-${n}`));
  const neighbours = COLOURS.slice(1).map((c, i) => [COLOURS[i] ?? '', c] as const);

  it('stand out from both surfaces a chart sits on (measured: 3.23 at the least, --c-2 on --raise)', () => {
    for (const surface of ['--bg', '--raise']) for (const c of COLOURS) expect(contrast(c, value(surface)), `${c} on ${surface}`).toBeGreaterThanOrEqual(3);
  });

  it('neighbours differ for everyone (measured: 20.3 at the least)', () => {
    for (const [a, b] of neighbours) expect(apart(a, b), `${a} ${b}`).toBeGreaterThanOrEqual(15);
  });

  it('neighbours differ with red or green colour blindness (measured: 11.7 at the least)', () => {
    for (const [a, b] of neighbours) for (const sight of ['protan', 'deutan'] as const) expect(apart(a, b, sight), `${a} ${b} ${sight}`).toBeGreaterThanOrEqual(8);
  });

  it('none is a grey, and none shouts on the dark surface', () => {
    for (const c of COLOURS) {
      const { l, c: chroma } = lightnessAndChroma(c);
      expect(chroma, c).toBeGreaterThanOrEqual(0.1);
      expect(l, c).toBeGreaterThanOrEqual(0.48);
      expect(l, c).toBeLessThanOrEqual(0.7);
    }
  });

  it('none is taken for "needs you" or "failed" (measured: 10.9 at the least)', () => {
    for (const c of COLOURS) for (const meaning of ['--sun', '--bad']) expect(apart(c, value(meaning)), `${c} ${meaning}`).toBeGreaterThanOrEqual(10);
  });
});

describe('one place for the look', () => {
  it('raw colours live in tokens.css and planets/, nowhere else', () => {
    const code = files(SRC, /\.tsx?$/)
      .map((path) => [name(path), readFileSync(path, 'utf8').replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, '')] as const)
      // Not colours of this app: a brand's own logo colours, and pages drawn inside a sandboxed frame.
      .filter(([file]) => !file.startsWith('planets/'));
    const holders = [...sheets, ...code]
      .filter(([file]) => file !== 'styles/tokens.css' && !file.startsWith('planets/'))
      .filter(([, text]) => /(?<![\w&-])#(?:[0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})\b(?!\w)/i.test(text) || /\b(?:rgb|hsl)a?\(\s*\d/.test(text))
      .map(([file]) => file);
    expect(holders).toEqual([]);
  });

  it('every var() a stylesheet reads without a fallback is defined somewhere', () => {
    const all = [...sheets, ...files(SRC, /\.tsx?$/).map((path) => [name(path), readFileSync(path, 'utf8')] as const)];
    const defined = new Set(all.flatMap(([, text]) => [...text.matchAll(/(--[a-z][\w-]*)(?:['"](?: as string\])?)?\s*:/g)].map((m) => m[1])));
    const missing = sheets.flatMap(([file, text]) =>
      [...text.matchAll(/var\((--[\w-]+)\)/g)].filter((m) => !defined.has(m[1])).map((m) => `${file} ${m[1]}`),
    );
    expect([...new Set(missing)]).toEqual([]);
  });

  it('the old token names are gone', () => {
    const old = /--(?:night|surface|raised|canopus|sand|muted|gold|on-gold|ember|oasis|sky|rose|elev-1|comet-head|dune-near|shadow-card|f-(?:body|display|num|pixel)|radius-[sml])(?![\w-])/;
    for (const [file, text] of sheets) expect(text, file).not.toMatch(old);
    for (const path of files(SRC, /\.tsx?$/)) expect(readFileSync(path, 'utf8'), name(path)).not.toMatch(new RegExp(`var\\(${old.source}`));
  });

  it('type comes in the six sizes, one family and code', () => {
    for (const [file, css] of sheets) {
      if (file === 'styles/tokens.css') continue;
      for (const [, size = ''] of css.matchAll(/font-size:\s*([^;]+);/g)) {
        expect(size, file).toMatch(/^(?:var\(--t-(?:small|ui|read|lead|head|view)\)|inherit|0)$/);
      }
      for (const [, font = ''] of css.matchAll(/(?:^|[\s;{])font:\s*([^;]+);/g)) {
        expect(font, file).toMatch(/^(?:inherit|(?:\d{3} )?var\(--t-(?:small|ui|read|lead|head|view)\)\/[\d.]+(?:px)? var\(--(?:font|mono)\))$/);
      }
      for (const [, family = ''] of css.matchAll(/font-family:\s*([^;]+);/g)) expect(family, file).toMatch(/^(?:var\(--(?:font|mono)\)|inherit)$/);
      expect(css, file).not.toMatch(/text-transform:\s*uppercase/);
    }
  });

  it('there is no light theme', () => {
    expect(tokens).toMatch(/color-scheme:\s*dark;/);
    for (const [file, css] of sheets) expect(css, file).not.toMatch(/prefers-color-scheme|data-theme/);
  });
});

describe('sun yellow means "this needs you"', () => {
  // A new place that uses it is a decision: add it here with the reason it needs the person.
  const NEEDS_YOU: Readonly<Record<string, RegExp>> = {
    'browser/botBrowser.css': /^(?:\.browser-panel\[data-control='person'\] \.browser-window|\.bb-badge\[data-control='person'\])$/, // you hold the browser; the bot waits for it back
    'chat/dock.css': /^\.goal-bar-state\[data-needs-you\]$/, // the goal waits for an answer in its plan
    'chat/essentials.css': /^\.chat-plan-waits$/, // a plan the bot wrote, waiting for your yes
    'styles/approval.css': /^\.approval-card$/, // the bot asks; settled cards go grey
    'styles/askbar.css': /^\.ask-bar-state-(?:approval|blocked)$/,
    'styles/chat.css': /^\.tool-status\[data-status='waiting'\]$/, // the step whose question is open
    'styles/connections.css': /^\.connection-tag\[data-status='needs_keys'\]$/, // a program that waits for a value only you have
    'styles/galaxy.css': /^\.galaxy-planet\[data-state='waiting'\]/,
    'styles/gallery.css': /^\.gallery-item\[data-state='needs_sign_in'\] \.gallery-end$/, // a sign-in that ended
    'styles/godmode.css': /^\.god-(?:bar-waits\[data-needs-you\]|figures \[data-needs-you\] dd)$/, // the steps God mode set aside for you
    'styles/jobs.css': /^(?:\.job-item\[data-state='jobItemNeedsYou'\] \.job-item-state|\.job-ask|\.job-ask-title)$/, // the step and the question that wait for you
    'styles/logbook.css': /^\.logbook-now-step\[data-kind='approval'\]/,
    'styles/notices.css': /^\.update-notice-edge$/, // an update waits for your yes
    'styles/runpanel.css': /^\.run-step-status\[data-status='waiting'\]$/,
    'styles/sheets.css': /^\.sg-cell\[data-mark='clash'\]::before$|^\.sv-clash/, // two values for one cell: only you can say which stays
    'styles/shell.css': /^\[data-state='waiting'\]|\[data-needs-you\]/,
    'styles/skills.css': /^\.skills-ask \.skills-name::after$/, // a skill a bot proposes, waiting for your yes
    'styles/ui.css': /^\.work-mark\[data-state='waiting'\]|data-needs-you|needs-you|needs_sign_in/, // the shared pieces, each asked for by name
    'teams/teams.css': /^\.team-live > header \[data-needs-you\]$/, // the goal a team works on waits for you
  };
  it('is used only where something waits for the person', () => {
    const found: string[] = [];
    const used = new Set<string>();
    for (const [file, css] of sheets) {
      if (file === 'styles/tokens.css') continue;
      for (const [, selector = '', body = ''] of css.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
        if (!/var\(--sun(?:-wash)?\)/.test(body)) continue;
        const sel = selector.trim().replace(/\s+/g, ' ');
        if ((NEEDS_YOU[file] ?? /$^/).test(sel)) used.add(file);
        else found.push(`${file} ${sel}`);
      }
    }
    expect(found).toEqual([]);
    // And no reason outlives its rule.
    expect(Object.keys(NEEDS_YOU).filter((file) => !used.has(file))).toEqual([]);
  });
});
