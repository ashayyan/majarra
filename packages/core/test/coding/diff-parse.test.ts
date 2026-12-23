import { describe, expect, it } from 'vitest';
import { parseUnifiedDiff } from '../../src/coding/diff-parse.js';

const MODIFIED = [
  'diff --git a/src/a.ts b/src/a.ts',
  'index 1111111..2222222 100644',
  '--- a/src/a.ts',
  '+++ b/src/a.ts',
  '@@ -1,3 +1,3 @@ export function a() {',
  ' one',
  '-two',
  '+TWO',
  ' three',
  '\\ No newline at end of file',
  '',
].join('\n');

describe('parseUnifiedDiff (P7-B4)', () => {
  it('reads a modified file into hunks with line numbers on each side', () => {
    const { files, truncated } = parseUnifiedDiff(MODIFIED);
    expect(truncated).toBe(false);
    expect(files).toEqual([
      {
        path: 'src/a.ts',
        oldPath: null,
        status: 'modified',
        binary: false,
        hunks: [
          {
            header: '@@ -1,3 +1,3 @@ export function a() {',
            lines: [
              { kind: 'context', text: 'one', oldNo: 1, newNo: 1 },
              { kind: 'del', text: 'two', oldNo: 2, newNo: null },
              { kind: 'add', text: 'TWO', oldNo: null, newNo: 2 },
              { kind: 'context', text: 'three', oldNo: 3, newNo: 3 },
            ],
          },
        ],
      },
    ]);
  });

  it('reads added, deleted, renamed and binary files, and paths with spaces and accents', () => {
    const text = [
      'diff --git a/new file.txt b/new file.txt',
      'new file mode 100644',
      'index 0000000..3333333',
      '--- /dev/null',
      '+++ b/new file.txt',
      '@@ -0,0 +1 @@',
      '+hello',
      'diff --git a/café.md b/café.md',
      'deleted file mode 100644',
      'index 4444444..0000000',
      '--- a/café.md',
      '+++ /dev/null',
      '@@ -1 +0,0 @@',
      '-bonjour',
      'diff --git a/old.ts b/new.ts',
      'similarity index 100%',
      'rename from old.ts',
      'rename to new.ts',
      'diff --git a/logo.png b/logo.png',
      'new file mode 100644',
      'index 0000000..5555555',
      'Binary files /dev/null and b/logo.png differ',
      '',
    ].join('\n');
    const { files } = parseUnifiedDiff(text);
    expect(files.map((f) => [f.path, f.oldPath, f.status, f.binary])).toEqual([
      ['new file.txt', null, 'added', false],
      ['café.md', null, 'deleted', false],
      ['new.ts', 'old.ts', 'renamed', false],
      ['logo.png', null, 'added', true],
    ]);
    expect(files[0]?.hunks[0]?.lines).toEqual([{ kind: 'add', text: 'hello', oldNo: null, newNo: 1 }]);
    expect(files[1]?.hunks[0]?.lines).toEqual([{ kind: 'del', text: 'bonjour', oldNo: 1, newNo: null }]);
  });

  it('unquotes paths git quoted', () => {
    const text = ['diff --git "a/q\\"x.ts" "b/q\\"x.ts"', '--- "a/q\\"x.ts"', '+++ "b/q\\"x.ts"', '@@ -1 +1 @@', '-a', '+b', ''].join('\n');
    expect(parseUnifiedDiff(text).files[0]?.path).toBe('q"x.ts');
  });

  it('stops at the line limit and says truncated', () => {
    const body = Array.from({ length: 50 }, (_, i) => `+line ${i}`);
    const text = ['diff --git a/a b/a', '--- a/a', '+++ b/a', '@@ -0,0 +1,50 @@', ...body, ''].join('\n');
    const { files, truncated } = parseUnifiedDiff(text, { maxLines: 10 });
    expect(truncated).toBe(true);
    expect(files[0]?.hunks[0]?.lines).toHaveLength(10);
  });

  it('stops at the file limit and cuts a very long line', () => {
    const one = (n: number) => [`diff --git a/f${n} b/f${n}`, `--- a/f${n}`, `+++ b/f${n}`, '@@ -1 +1 @@', '-a', `+${'x'.repeat(50)}`];
    const text = [...one(1), ...one(2), ...one(3), ''].join('\n');
    const { files, truncated } = parseUnifiedDiff(text, { maxFiles: 2, maxLineLength: 20 });
    expect(truncated).toBe(true);
    expect(files.map((f) => f.path)).toEqual(['f1', 'f2']);
    expect(files[0]?.hunks[0]?.lines[1]?.text).toHaveLength(20);
  });

  it('gives nothing for an empty diff', () => {
    expect(parseUnifiedDiff('')).toEqual({ files: [], truncated: false });
  });
});
