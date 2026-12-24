import { describe, expect, it } from 'vitest';
import { judgeCommand } from '../../src/policy/command-judge.js';
import { JOB, PC_JOB, pc, readerOf, server } from './judge-places.js';

/**
 * Reading takes time in step with the length of the text, for every language the judge reads: a
 * quarter of a megabyte of the pieces that make careless patterns go round and round.
 */
const SIZE = 256 * 1024;
const LIMIT = 2_500;
/** A word before it where the language needs one, the piece that is repeated, and what closes it. */
type Shape = readonly [name: string, start: string, piece: string, end?: string];

const POSIX: readonly Shape[] = [
  ['blanks', '', ' '],
  ['new lines', '', '\n'],
  ['words', 'echo ', 'a '],
  ['one word', 'echo ', 'a'],
  ['commands', '', 'ls;'],
  ['pipes', 'ls', '|ls'],
  ['open quotes', '', "'"],
  ['double quotes', 'echo ', '"" '],
  ['strokes', 'echo ', '\\'],
  ['open brackets', '', '('],
  ['open braces', 'echo ', '{a,'],
  ['braces', 'echo ', '{a} '],
  ['braces in one word', 'echo ', '{a}'],
  ['substitutions', '', '$(a'],
  ['backquotes', 'echo ', '`a` '],
  ['open variables', 'echo ', '${a'],
  ['variables', 'echo ', '$a'],
  ['assignments', '', 'a=1 '],
  ['growing values', 'a=xx;', 'a=$a$a;'],
  ['here texts', '', 'cat <<A\n'],
  ['globs', 'ls ', '*'],
  ['comments', '', '#a\n'],
  ['functions', '', 'f(){ f;};'],
  ['cases', '', 'case a in a) ;; esac;'],
  ['sums', 'echo $((1', '+1', '))'],
  ['tests', '[[ a ', '&& a ', ']]'],
];
const CMD: readonly Shape[] = [
  ['escapes', 'echo ', '^'],
  ['variables', 'echo ', '%a%'],
  ['open variables', 'echo ', '%a'],
  ['quotes', 'echo ', '"'],
  ['commands', '', 'dir&'],
  ['brackets', '', '('],
  ['lines', '', 'echo a\r\n'],
  ['substitutions', 'echo ', '%a:b=c%'],
];
const POWERSHELL: readonly Shape[] = [
  ['pipes', 'gci', '|gci'],
  ['brackets', '', '('],
  ['blocks', '', '{'],
  ['variables', '', '$a;'],
  ['calls', '$a', '.b()'],
  ['types', '', '[a]::b;'],
  ['quotes', '', "'"],
  ['double quotes', '', '"$('],
  ['ticks', 'echo ', '`'],
  ['comments', '', '<#'],
  ['sums', '$a = 1', ' + 1'],
  ['here texts', '', "@'\n"],
];
const PYTHON: readonly Shape[] = [
  ['names', '', 'a '],
  ['one name', '', 'a'],
  ['dots', 'a', '.a'],
  ['followed dots', 'import os\nos', '.path'],
  ['imports', '', 'import os\n'],
  ['import list', 'import os', ', os'],
  ['given names', 'import os\n', 'a = os\n'],
  ['a chain of names', 'import os\n', 'a = b\nb = a\n'],
  ['calls', 'f', '()'],
  ['brackets', '', '('],
  ['closed brackets', '', '()'],
  ['lists', 'a = [', '[],', ']'],
  ['quotes', '', "'"],
  ['long quotes', '', "'''a'''"],
  ['texts', 'a = ', "'a' "],
  ['texts with code', '', "f'{a}'\n"],
  ['texts in texts', '', "f'{"],
  ['sums', 'import os\nos.remove("a"', ' + "a"', ')'],
  ['paths', 'from pathlib import Path\n(Path("a")', ' / "a"', ').unlink()'],
  ['deletes', 'import os\n', 'os.remove(a)\n'],
  ['deletes of one long name', 'import os\nd = "a"\n', 'os.remove(d + d + d)\n'],
  ['starts', 'import subprocess as s\n', 's.run(["ls"])\n'],
  ['lambdas', '', 'lambda a, '],
  ['loops', '', 'for a in b: pass\n'],
  ['with', '', 'with a as b, '],
  ['comments', '', '#\n'],
  ['hashes', '', '#'],
  ['cases', '', 'case a\n'],
  ['commas', 'a', ', a'],
  ['definitions', '', 'def f(a, b=1): return a\n'],
  ['sql', 'c.execute("', 'drop;', '")'],
];
const JS: readonly Shape[] = [
  ['names', '', 'a;'],
  ['dots', 'a', '.a'],
  ['followed members', "const fs = require('fs'); fs", '.promises'],
  ['followed indexes', "const fs = require('fs'); fs", "['promises']"],
  ['requires', '', "require('fs').existsSync(a);"],
  ['import list', 'import {', 'a,', "} from 'fs'"],
  ['patterns', '', '/a/;'],
  ['slashes', 'a', ' / a'],
  ['ends of blocks', '', '{}/a\n'],
  ['templates', '', '`${a}`;'],
  ['templates in templates', '', '`${'],
  ['objects', '', '{'],
  ['closed objects', '', '({a:1});'],
  ['arrays', '', '['],
  ['indexes', 'a', '[a]'],
  ['added indexes', 'a', "['a'+b]"],
  ['given names', "const fs = require('fs');", 'const a = fs;'],
  ['destructured', "const fs = require('fs');", 'const {a} = fs;'],
  ['arrows', '', 'a=>'],
  ['commas', '(a', ',a', ')'],
  ['comments', '', '/* */'],
  ['old comments', '', '<!'],
  ['quotes', '', '"'],
  ['keys', 'a = {', 'a:1,', '}'],
  ['deletes', "const fs = require('fs');", 'fs.rmSync(a);'],
  ['sums', "require('fs').rmSync('a'", "+'a'", ')'],
  ['starts', "const {spawn} = require('child_process');", "spawn('ls',['a'],{cwd:'b'});"],
];
const PLAIN: readonly Shape[] = [
  ['names', '', 'a '],
  ['prints', '', 'print 1;'],
  ['quotes', '', '"'],
  ['filled in', '"', '#{a}', '"'],
  ['open code in texts', '"', '#{', '"'],
  ['braces in texts', '"', '{$a', '"'],
  ['patterns', '', '/a/;'],
  ['dollars', '', '$a;'],
  ['brackets', '', '('],
  ['pairs', '', 'q(a);'],
  ['open pairs', '', 'q('],
  ['calls', 'print(', 'array_map(', ')'],
  ['stars', '', '*'],
  ['tags', '', '<? '],
];
const SQL: readonly Shape[] = [
  ['statements', '', 'select 1;'],
  ['quotes', 'select ', "'"],
  ['pairs of quotes', 'select ', "''"],
  ['comments', '', '--\n'],
  ['long comments', '', '/*'],
  ['dollars', '', '$a$'],
  ['with', 'with a as (select 1)', ', a as (select 1)'],
  ['words', '', 'drop '],
  ['brackets', 'select ', '('],
];
const MAKE: readonly Shape[] = [
  ['rules', 'all:\n', 'a:\n'],
  ['recipes', 'all:\n', '\techo a\n'],
  ['variables', 'all:\n\techo $(A)\n', 'A += a\n'],
  ['nested variables', 'all:\n\techo ', '$(A'],
  ['doubling', 'all:\n\techo $(A)\nA = a\n', 'A := $(A)$(A)\n'],
  ['long lines', 'all:\n', ' \\\n'],
  ['conditions', 'all:\n', 'ifeq (a,b)\n'],
];
const YAML: readonly Shape[] = [
  ['services', 'services:\n', '  a:\n    image: b\n'],
  ['depth', '', '['],
  ['maps', '', '{a: '],
  ['lists', 'services:\n  a:\n    volumes:\n', '      - ./a:/b\n'],
  ['quotes', 'services: ', '"'],
  ['blanks', '', ' '],
  ['colons', '', ':'],
  ['anchors', '', '&a '],
];
const CRON: readonly Shape[] = [
  ['lines', '', '* * * * * ls\n'],
  ['stars', '', '* '],
  ['settings', '', 'A=b\n'],
];

const fill = ([, start, piece, end = '']: Shape, size: number): string => start + piece.repeat(Math.max(0, Math.floor((size - start.length - end.length) / piece.length))) + end;
const FILES: readonly (readonly [language: string, command: string, file: string, shapes: readonly Shape[], shell: 'posix' | 'cmd' | 'powershell'])[] = [
  ['Bash', 'bash x.sh', 'x.sh', POSIX, 'posix'],
  ['cmd', 'x.bat', 'x.bat', CMD, 'cmd'],
  ['PowerShell', '.\\x.ps1', 'x.ps1', POWERSHELL, 'powershell'],
  ['Python', 'python3 x.py', 'x.py', PYTHON, 'posix'],
  ['JavaScript', 'node x.js', 'x.js', JS, 'posix'],
  ['Ruby', 'ruby x.rb', 'x.rb', PLAIN, 'posix'],
  ['Perl', 'perl x.pl', 'x.pl', PLAIN, 'posix'],
  ['PHP', 'php x.php', 'x.php', PLAIN, 'posix'],
  ['SQL', 'sqlite3 a.db < x.sql', 'x.sql', SQL, 'posix'],
  ['make', 'make', 'Makefile', MAKE, 'posix'],
  ['Compose', 'docker compose up', 'compose.yaml', YAML, 'posix'],
  ['cron', 'crontab x.cron', 'x.cron', CRON, 'posix'],
];

async function time(command: string, files: Record<string, string>, shell: 'posix' | 'cmd' | 'powershell' = 'posix'): Promise<number> {
  const job = shell === 'posix' ? JOB : PC_JOB;
  const place = shell === 'posix' ? server : pc(shell);
  const inJob = Object.fromEntries(Object.entries(files).map(([name, text]) => [`${job}/${name}`, text]));
  const before = performance.now();
  await judgeCommand(command, place, readerOf(inJob, {}, shell !== 'posix'));
  return performance.now() - before;
}

describe.each(FILES)('256 KB of %s', (_language, command, file, shapes, shell) => {
  it.each(shapes.map((shape) => [shape[0], shape] as const))('%s', async (_name, shape) => {
    const text = fill(shape, SIZE);
    expect(text.length).toBeGreaterThan(SIZE - 100);
    expect(await time(command, { [file]: text }, shell)).toBeLessThan(LIMIT);
  });
});

describe('awk, sed and jq scripts at the longest a command can be', () => {
  it.each([
    ['awk', "awk '", '{print $1} ', "' a"],
    ['awk quotes', "awk '", '"" ', "' a"],
    ['awk patterns', "awk '", '/a/ ', "' a"],
    ['awk brackets', "awk '", '(', "' a"],
    ['sed', "sed '", 's/a/b/;', "' a"],
    ['sed strokes', "sed 's/", '\\/', "/b/' a"],
    ['sed blocks', "sed '", '{', "' a"],
    ['jq', "jq '", '.a|', ".' a.json"],
    ['find', 'find . ', '-name a -o ', '-print'],
    ['xargs', 'ls | ', 'xargs ', 'ls'],
  ] as const)('%s', async (...shape) => {
    expect(await time(fill(shape, 20_000), {})).toBeLessThan(LIMIT);
  });
});

it('sends back what is longer than it reads', async () => {
  const { verdict } = await judgeCommand(`echo ${'a'.repeat(20_000)}`, server, readerOf({}));
  expect(verdict.do).toBe('send_back');
  const long = await judgeCommand('python3 x.py', server, readerOf({ [`${JOB}/x.py`]: '#'.repeat(SIZE + 1) }));
  expect(long.verdict.do).toBe('send_back');
});
