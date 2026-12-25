// @vitest-environment node
import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ESLint } from 'eslint';
import { describe, expect, it } from 'vitest';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');

async function lintAs(path: string, code: string) {
  const eslint = new ESLint({ cwd: root });
  const [result] = await eslint.lintText(code, { filePath: join(root, path) });
  return result?.messages ?? [];
}

describe('P0-F2 lint: no inline strings, no physical direction', () => {
  it('fails on the seeded bad file', async () => {
    const code = readFileSync(join(root, 'test/fixtures/seeded-bad.tsx.txt'), 'utf8');
    const messages = await lintAs('src/__seeded__.tsx', code);
    const count = (rule: string) => messages.filter((m) => m.ruleId === rule).length;

    // ml-2, pl-3, mr-4 (through the local `side` constant), right-0, text-left,
    // plus marginLeft and textAlign: 'left' in style.
    expect(count('majarra/no-physical-direction')).toBe(7);
    // the paragraph text, aria-label="Close", "x", alt="logo", {'inline string'},
    // both branches of the Loading/Ready conditional, both branches of the alt conditional.
    expect(count('majarra/no-inline-strings')).toBe(9);
    expect(messages.every((m) => m.severity === 2)).toBe(true);
  });

  it('does not flag numbers, logical classes or non-visible attributes', async () => {
    const code = [
      'export const Ok = ({ n }: { n: number }) => (',
      '  <p className="ms-2 pe-4 start-0 text-start" lang="en" dir="ltr" data-x="left">',
      '    {n} 0 · 12%',
      '  </p>',
      ');',
    ].join('\n');
    expect(await lintAs('src/__ok__.tsx', code)).toEqual([]);
  });

  it('does not flag strings that only pick a class or a translated key', async () => {
    const code = [
      "const t = (k: string) => k;",
      "export const Ok = ({ side, busy }: { side: string; busy: boolean }) => (",
      "  <p className={side === 'right' ? 'text-end' : 'text-start'} title={busy ? t('busy') : t('idle')}>",
      "    {busy ? t('loading') : t('ready')}",
      "    <span className={busy && 'ms-2'} style={{ textAlign: 'start' }} />",
      "  </p>",
      ");",
    ].join('\n');
    expect(await lintAs('src/__ok2__.tsx', code)).toEqual([]);
  });

  it('flags physical classes reached by + or an inline lookup', async () => {
    const code = [
      "export const Bad = ({ extra, i }: { extra: string; i: number }) => (",
      "  <p className={'ml-2 ' + extra}>",
      "    <span className={['text-start', 'text-left'][i]} />",
      "    <span className={{ a: 'ms-2', b: 'pr-3' }[extra]} />",
      "  </p>",
      ");",
    ].join('\n');
    const found = (await lintAs('src/__bad3__.tsx', code)).filter((m) => m.ruleId === 'majarra/no-physical-direction');
    expect(found).toHaveLength(3);
  });

  it('resolves names in a constant where the constant was written', async () => {
    const code = [
      "const alignment = 'text-start';",
      "const panelClass = alignment;",
      "export const Ok = () => {",
      "  const alignment = 'text-left';",
      "  return <div data-alignment={alignment} className={panelClass} />;",
      "};",
    ].join('\n');
    expect(await lintAs('src/__ok3__.tsx', code)).toEqual([]);
  });

  it('does not read the whole initializer of a destructured constant', async () => {
    const code = [
      "const [panelClass] = ['text-start', 'text-left'];",
      "export const Ok = () => <div className={panelClass} />;",
    ].join('\n');
    expect(await lintAs('src/__ok4__.tsx', code)).toEqual([]);
  });

  it('passes on the shell source', async () => {
    const eslint = new ESLint({ cwd: root });
    const results = await eslint.lintFiles(['src/**/*.{ts,tsx}']);
    const problems = results.flatMap((r) => r.messages.map((m) => `${r.filePath}:${m.line} ${m.ruleId}`));
    expect(problems).toEqual([]);
    // Lints the whole renderer source: slower than the default 5 s on a busy runner; a Windows runner has taken over 60 s.
  }, 180_000);
});

describe('P0-F2 CSS: logical properties only', () => {
  const PHYSICAL_CSS =
    /\b(?:margin|padding|border|inset|scroll-margin|scroll-padding)-(?:left|right)\b|(?:^|[\s;{])(?:left|right)\s*:|\b(?:text-align|float|clear)\s*:\s*(?:left|right)\b|\bborder-(?:top|bottom)-(?:left|right)-radius\b/;

  function cssFiles(dir: string): string[] {
    return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
      const path = join(dir, entry.name);
      if (entry.isDirectory()) return cssFiles(path);
      return entry.name.endsWith('.css') ? [path] : [];
    });
  }

  it('flags a seeded physical rule', () => {
    expect(PHYSICAL_CSS.test('.a { margin-left: 4px; }')).toBe(true);
    expect(PHYSICAL_CSS.test('.a{right:0}')).toBe(true);
    expect(PHYSICAL_CSS.test('.a { text-align: left; }')).toBe(true);
    expect(PHYSICAL_CSS.test('.a { margin-inline-start: 4px; inset-inline-end: 0; }')).toBe(false);
  });

  it('src CSS uses no physical left/right', () => {
    for (const file of cssFiles(join(root, 'src'))) {
      const css = readFileSync(file, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
      expect(css, file).not.toMatch(PHYSICAL_CSS);
    }
  });
});
