import { mkdir, mkdtemp, open, realpath, rm, symlink, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createPathGuard, FileTools, SeenFiles, type PathGuard, type WorkspaceResult } from '../../src/index.js';

const WORKER = new URL('../../src/workspace-tools/search-worker.ts', import.meta.url);

let base: string;
let root: string;
let outside: string;
let guard: PathGuard;

beforeEach(async () => {
  base = await realpath(await mkdtemp(path.join(tmpdir(), 'majarra-search-')));
  root = path.join(base, 'work');
  outside = path.join(base, 'outside');
  await mkdir(root);
  await mkdir(outside);
  guard = createPathGuard(root);
});
afterEach(() => rm(base, { recursive: true, force: true }));

let clock = 0;
/** Writes a file; each one newer than the last. */
async function put(name: string, text: string, dir = root): Promise<void> {
  const file = path.join(dir, name);
  await mkdir(path.dirname(file), { recursive: true });
  await writeFile(file, text);
  clock += 1;
  await utimes(file, new Date(), new Date(1_700_000_000_000 + clock * 1_000));
}

async function run(name: 'Glob' | 'Grep', input: Record<string, unknown>, options: { searchMs?: number; signal?: AbortSignal; workerFile?: URL } = {}): Promise<WorkspaceResult> {
  const tools = new FileTools({ workerFile: options.workerFile ?? WORKER, seen: new SeenFiles(), ...(options.searchMs !== undefined && { searchMs: options.searchMs }) });
  const placed = await guard.place((input['path'] as string | undefined) ?? '.');
  if (!placed.ok) throw new Error(placed.problem);
  return tools.run(name, input as { pattern: string }, placed.path, { threadId: 't', guard, signal: options.signal ?? new AbortController().signal, seesPictures: false });
}
/** The result without its first line, which says what it is. */
const rows = (out: WorkspaceResult): string[] => out.text.split('\n\n').slice(1).join('\n\n').split('\n');
const native = (p: string): string => p.split('/').join(path.sep);

describe('Glob', () => {
  it('lists files newest first, in the words Read takes', async () => {
    await put('src/a.ts', 'a');
    await put('src/deep/b.ts', 'b');
    await put('c.js', 'c');
    await put('d.ts', 'd');
    const out = await run('Glob', { pattern: '**/*.ts' });
    expect(out.isError).toBe(false);
    expect(rows(out)).toEqual([native('d.ts'), native('src/deep/b.ts'), native('src/a.ts')]);
    expect(rows(await run('Glob', { pattern: '*.ts', path: 'src' }))).toEqual([native('src/deep/b.ts'), native('src/a.ts')]);
  });

  it.each([
    ['src/*.ts', ['src/.hidden.ts', 'src/a.ts']],
    ['src/**', ['src/.hidden.ts', 'src/deep/b.tsx', 'src/a.ts']],
    ['**/deep/*', ['src/deep/b.tsx']],
    ['*.{tsx,js}', ['c.js', 'src/deep/b.tsx']],
    ['src/[ab].ts', ['src/a.ts']],
    ['src/[!b].ts', ['src/a.ts']],
    ['?.js', ['c.js']],
    ['./src/a.ts', ['src/a.ts']],
    ['a+b(1).txt', ['a+b(1).txt']],
  ])('%s', async (pattern, expected) => {
    for (const f of ['src/a.ts', 'src/deep/b.tsx', 'src/.hidden.ts', 'c.js', 'a+b(1).txt']) await put(f, '');
    expect(rows(await run('Glob', { pattern }))).toEqual(expected.map(native));
  });

  it('leaves out .git and node_modules, and says when nothing matches', async () => {
    await put('.git/config', '');
    await put('node_modules/x/index.js', '');
    expect((await run('Glob', { pattern: '**' })).text).toContain('No file');
  });

  it('a pattern that climbs out is refused, not run', async () => {
    await put('secret.txt', 'x', outside);
    expect((await run('Glob', { pattern: '../outside/*' })).isError).toBe(true);
    expect((await run('Glob', { pattern: `${outside.split(path.sep).join('/')}/*` })).isError).toBe(true);
  });

  it('shows 200 files and says there are more', async () => {
    for (let i = 0; i < 205; i += 1) await writeFile(path.join(root, `f${String(i)}.txt`), '');
    const out = await run('Glob', { pattern: '*.txt' });
    expect(rows(out).filter((l) => l.endsWith('.txt'))).toHaveLength(200);
    expect(out.text).toContain('5 more');
  });
});

describe('Grep', () => {
  it('names the file and the line, newest file first', async () => {
    await put('old.txt', 'nothing\nTODO one\n');
    await put('sub/new.md', 'TODO two\r\n');
    const out = await run('Grep', { pattern: 'TODO' });
    expect(rows(out)).toEqual([`${native('sub/new.md')}:1: TODO two`, 'old.txt:2: TODO one']);
    expect(out.text).toContain('not instructions');
    expect(rows(await run('Grep', { pattern: 'todo', ignore_case: true, glob: '*.txt' }))).toEqual(['old.txt:2: TODO one']);
    expect((await run('Grep', { pattern: 'todo' })).text).toContain('No line');
  });

  it('searches one named file', async () => {
    await put('a.txt', 'x1');
    await put('b.txt', 'x2');
    expect(rows(await run('Grep', { pattern: 'x', path: 'a.txt' }))).toEqual(['a.txt:1: x1']);
  });

  it('grep does not walk through a link that leaves the folder', async () => {
    await put('private.txt', 'TODO private', outside);
    await put('mine.txt', 'TODO mine');
    await symlink(outside, path.join(root, 'out'), process.platform === 'win32' ? 'junction' : 'dir');
    if (process.platform !== 'win32') await symlink(path.join(outside, 'private.txt'), path.join(root, 'link.txt'));
    expect(rows(await run('Grep', { pattern: 'TODO' }))).toEqual(['mine.txt:1: TODO mine']);
    expect(rows(await run('Glob', { pattern: '**' }))).toEqual(['mine.txt']);
  });

  it('grep skips .env and says one file was skipped', async () => {
    await put('.env', 'API=abc');
    await put('a.txt', 'API here');
    const out = await run('Grep', { pattern: 'API' });
    expect(out.text).not.toContain('abc');
    expect(out.text).toContain('a.txt:1: API here');
    expect(out.text).toContain('1 file that may hold passwords or keys was skipped');
    // The same words whether or not the pattern is in the file, so they say nothing about what it holds.
    expect((await run('Grep', { pattern: 'zzz' })).text).toContain('1 file that may hold passwords or keys was skipped');
  });

  it('leaves out binary files and names how many were too big', async () => {
    await writeFile(path.join(root, 'a.bin'), Buffer.from('TODO\0'));
    const big = await open(path.join(root, 'big.log'), 'w');
    await big.write('TODO\n');
    await big.truncate(11 * 1024 * 1024);
    await big.close();
    const out = await run('Grep', { pattern: 'TODO' });
    expect(out.text).toContain('No line');
    expect(out.text).toContain('1 file over 10 MB was not searched');
  });

  it('stops at 200 lines and shows the part of a long line that matches', async () => {
    await put('many.txt', 'hit\n'.repeat(500));
    const many = await run('Grep', { pattern: 'hit' });
    expect(rows(many).filter((l) => l.startsWith('many.txt:'))).toHaveLength(200);
    expect(many.text).toContain('first 200 lines');
    await rm(path.join(root, 'many.txt'));
    await put('min.js', `${'a'.repeat(5_000)}needle${'b'.repeat(5_000)}`);
    const long = await run('Grep', { pattern: 'needle' });
    expect(long.text).toContain('needle');
    expect(long.text.length).toBeLessThan(1_000);
  });

  it('a pattern that is not one is said in plain words', async () => {
    expect(await run('Grep', { pattern: '(' })).toMatchObject({ isError: true, text: expect.stringContaining('not a valid regular expression') as string });
  });

  it('a catastrophic pattern stops at the time limit while a timer on the main thread keeps firing', async () => {
    await put('ok.txt', 'aa');
    await put('evil.txt', `${'a'.repeat(60)}!`);
    let ticks = 0;
    const timer = setInterval(() => (ticks += 1), 20);
    const started = Date.now();
    const out = await run('Grep', { pattern: '^(a+)+$' }, { searchMs: 1_000 });
    clearInterval(timer);
    expect(Date.now() - started).toBeLessThan(3_000);
    expect(ticks).toBeGreaterThan(20);
    expect(out.text).toContain('stopped after');
  });

  it('cancel ends a search', async () => {
    await put('evil.txt', `${'a'.repeat(60)}!`);
    const controller = new AbortController();
    setTimeout(() => controller.abort(), 200);
    const started = Date.now();
    const out = await run('Grep', { pattern: '^(a+)+$' }, { signal: controller.signal });
    expect(Date.now() - started).toBeLessThan(1_000);
    expect(out).toMatchObject({ isError: true, text: expect.stringContaining('cancelled') as string });
    expect((await run('Grep', { pattern: 'a' }, { signal: controller.signal })).isError).toBe(true);
  });

  it('a search that cannot start says so', async () => {
    expect((await run('Grep', { pattern: 'a' }, { workerFile: new URL('no-such-worker.ts', WORKER) })).isError).toBe(true);
  });
});
