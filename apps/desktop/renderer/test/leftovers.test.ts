import { existsSync, statSync } from 'node:fs';
import { dirname, join, posix } from 'node:path';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';
import en from '../src/i18n/en.json';
import { allSheets, read } from './styleSheet';

// Nothing stays behind when a screen changes: a line of copy nobody reads, a rule for a class nothing
// wears. The code is read as code, so a word in a comment, an import path or a role uses nothing, and
// only modules the app can reach from main.tsx count.

const SRC = join(process.cwd(), 'src');

/** Copy that stays although nothing in the app reads it, each group with its reason. */
const KEPT_COPY: readonly { readonly keys: RegExp; readonly why: string }[] = [];

/** Classes that are not ours to put on. */
const KEPT_CLASSES: Readonly<Record<string, string>> = {
  'xterm-viewport': 'xterm.js puts it on its own scroller in the terminal',
};

interface Module {
  /** Every string in the code: literals, and the fixed parts of templates. */
  readonly strings: readonly string[];
  /** The strings that may name a class: not a role, a type or an id. */
  readonly worn: readonly string[];
  /** Fixed starts a template goes on from, inside one class name: `msg--${role}`. */
  readonly stems: readonly string[];
  readonly imports: readonly string[];
}

const NOT_WORN = /^(?:role|type|name|id|htmlFor|key|lang|dir|autoComplete|inputMode|aria-[\w-]+|data-[\w-]+)$/;

function parse(file: string): Module {
  const strings: string[] = [];
  const worn: string[] = [];
  const stems: string[] = [];
  const imports: string[] = [];
  const add = (text: string, wearable: boolean) => {
    strings.push(text);
    if (wearable) worn.push(text);
  };
  const visit = (node: ts.Node, wearable: boolean): void => {
    if ((ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) && node.moduleSpecifier) {
      if (ts.isStringLiteral(node.moduleSpecifier)) imports.push(node.moduleSpecifier.text);
      return;
    }
    if (ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword && node.arguments[0] && ts.isStringLiteralLike(node.arguments[0])) {
      imports.push(node.arguments[0].text);
      return;
    }
    if (ts.isJsxAttribute(node) && NOT_WORN.test(node.name.getText())) wearable = false;
    if (ts.isStringLiteralLike(node)) add(node.text, wearable);
    if (ts.isTemplateExpression(node)) {
      const parts = [node.head.text, ...node.templateSpans.map((s) => s.literal.text)];
      parts.forEach((part, i) => {
        add(part, wearable);
        const stem = /(?:^|\s)([a-z][\w-]*-)$/.exec(part)?.[1];
        if (stem && i < parts.length - 1) stems.push(stem);
      });
    }
    ts.forEachChild(node, (child) => visit(child, wearable));
  };
  visit(ts.createSourceFile(file, read(`src/${file}`), ts.ScriptTarget.Latest, true, file.endsWith('x') ? ts.ScriptKind.TSX : ts.ScriptKind.TS), true);
  return { strings, worn, stems, imports };
}

/** Every module the app loads, from its first one on, lazy screens and workers included. */
function reachable(): Map<string, Module> {
  const found = new Map<string, Module>();
  const next = ['main.tsx'];
  for (let file = next.pop(); file !== undefined; file = next.pop()) {
    if (found.has(file)) continue;
    const module = parse(file);
    found.set(file, module);
    for (const to of module.imports.filter((i) => i.startsWith('.'))) {
      const base = posix.join(dirname(file).replace(/\\/g, '/'), to);
      const hit = [base, `${base}.ts`, `${base}.tsx`, `${base}/index.ts`, `${base}/index.tsx`].find((p) => existsSync(join(SRC, p)) && statSync(join(SRC, p)).isFile());
      if (hit && /\.tsx?$/.test(hit)) next.push(hit);
    }
  }
  return found;
}

const modules = [...reachable().values()];
const sheets = allSheets();
const allCss = sheets.map(([, css]) => css).join('\n');

/** Said whole, or put together from two strings of one module: `${key}One`. */
function isRead(key: string): boolean {
  return modules.some(({ strings }) => {
    if (strings.includes(key)) return true;
    const says = new Set(strings);
    for (let cut = 3; cut <= key.length - 2; cut++) {
      if (/[A-Z]/.test(key[cut] ?? '') && says.has(key.slice(0, cut)) && says.has(key.slice(cut))) return true;
    }
    return false;
  });
}

describe('the copy', () => {
  it('finds the modules of the app', () => {
    expect(modules.length).toBeGreaterThan(250);
  });

  it('has no line that nothing shows', () => {
    const unread = Object.keys(en).filter((key) => !isRead(key));
    expect(unread.filter((key) => !KEPT_COPY.some(({ keys }) => keys.test(key)))).toEqual([]);
    // A reason that no longer holds goes too.
    for (const { keys, why } of KEPT_COPY) expect(unread.some((key) => keys.test(key)), why).toBe(true);
  });
});

describe('the stylesheets', () => {
  const worn = new Set(modules.flatMap((m) => m.worn.flatMap((s) => s.split(/[^\w-]+/))));
  const stems = [...new Set(modules.flatMap((m) => m.stems))];
  const isWorn = (name: string) => worn.has(name) || stems.some((stem) => name.startsWith(stem) && name.length > stem.length);
  const classes = (css: string) => [...new Set([...css.matchAll(/\.([a-zA-Z][\w-]*)(?=[^{}]*\{)/g)].map((m) => m[1] ?? ''))];

  it('have no rule for a class that nothing wears', () => {
    const left = sheets.flatMap(([file, css]) => classes(css).filter((c) => !isWorn(c) && !(c in KEPT_CLASSES)).map((c) => `${file} .${c}`));
    expect(left).toEqual([]);
    for (const [name, why] of Object.entries(KEPT_CLASSES)) expect(allCss.includes(`.${name}`) && !isWorn(name), why).toBe(true);
  });

  it('have no movement that nothing makes', () => {
    const moves = [...allCss.matchAll(/@keyframes\s+([\w-]+)/g)].map((m) => m[1] ?? '');
    expect(moves.filter((name) => !new RegExp(`animation(?:-name)?:[^;]*\\b${name}\\b`).test(allCss))).toEqual([]);
  });

  it('have no value that nothing takes', () => {
    const values = new Set([...allCss.matchAll(/(--[\w-]+)\s*:/g)].map((m) => m[1] ?? ''));
    const inCode = modules.flatMap((m) => m.strings).join(' ');
    expect([...values].filter((name) => !new RegExp(`var\\(${name}(?![\\w-])`).test(allCss) && !inCode.includes(name))).toEqual([]);
  });
});
