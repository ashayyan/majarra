import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const CODE = /\.(?:[cm]?[jt]sx?)$/;

/** Files Windows cannot tell apart: the same name but for its letter case, code also without its ending. */
function clashes(files: readonly string[]): string[][] {
  const byName = new Map<string, string[]>();
  for (const file of files) {
    const name = file.replace(CODE, '').toLowerCase();
    byName.set(name, [...(byName.get(name) ?? []), file]);
  }
  return [...byName.values()].filter((same) => new Set(same.map((file) => file.replace(CODE, ''))).size > 1);
}

describe('file names', () => {
  it('finds names that differ by letter case, with or without the same ending', () => {
    expect(clashes(['a/Panel.tsx', 'a/panel.ts', 'b/panel.ts', 'c/x.ts', 'c/x.css'])).toEqual([['a/Panel.tsx', 'a/panel.ts']]);
  });

  it('no two files in the repo are one file on Windows', () => {
    const files = execFileSync('git', ['ls-files', '-z', '--cached', '--others', '--exclude-standard'], {
      cwd: ROOT,
      encoding: 'utf8',
      maxBuffer: 64 * 1024 * 1024,
    })
      .split('\0')
      .filter(Boolean);
    expect(files.length).toBeGreaterThan(500);
    expect(clashes(files)).toEqual([]);
  });
});
