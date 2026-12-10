// @vitest-environment node
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ESLint } from 'eslint';
import { describe, expect, it } from 'vitest';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');

async function lintAs(path: string, code: string) {
  const eslint = new ESLint({ cwd: root });
  const [result] = await eslint.lintText(code, { filePath: join(root, path) });
  return (result?.messages ?? []).filter((m) => m.ruleId === 'majarra/no-password-input');
}

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    return statSync(path).isDirectory() ? sourceFiles(path) : /\.tsx?$/.test(name) ? [path] : [];
  });
}

describe('P1-F4a lint: Majarra never asks for a password or token', () => {
  it('fails on password inputs, however the type is written', async () => {
    const code = [
      "const kind = 'password';",
      'export const Bad = ({ secret }: { secret: boolean }) => (',
      '  <form>',
      '    <input type="password" />',
      "    <input type={'password'} />",
      "    <input type={secret ? 'password' : 'text'} />",
      '    <input type={kind} />',
      '    <input autoComplete="current-password" />',
      '  </form>',
      ');',
    ].join('\n');
    const messages = await lintAs('src/__seeded__.tsx', code);
    expect(messages).toHaveLength(5);
    expect(messages.every((m) => m.severity === 2)).toBe(true);
  });

  it('allows ordinary inputs and buttons', async () => {
    const code = 'export const Ok = () => (<form><input type="search" /><button type="button" /></form>);';
    expect(await lintAs('src/__ok__.tsx', code)).toEqual([]);
  });

  it('no source file mentions a password input', () => {
    for (const file of sourceFiles(join(root, 'src'))) {
      expect(readFileSync(file, 'utf8'), file).not.toMatch(/type\s*[=:]\s*\{?\s*['"]password['"]/);
    }
  });
});
