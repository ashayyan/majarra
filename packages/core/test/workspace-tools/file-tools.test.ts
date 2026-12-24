import { chmod, lstat, mkdir, mkdtemp, open, readdir, readFile, realpath, rename, rm, stat, symlink, utimes, writeFile } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createPathGuard, FileTools, isQuietRead, READ_CHARS_MAX, SeenFiles, WORKSPACE_INPUTS, type PathGuard, type PlacedPath, type WorkspaceResult } from '../../src/index.js';

const onWindows = process.platform === 'win32';
const linkFolder = (target: string, at: string) => symlink(target, at, onWindows ? 'junction' : 'dir');
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');

let base: string;
let root: string;
let outside: string;
let guard: PathGuard;
let tools: FileTools;

beforeEach(async () => {
  base = await realpath(await mkdtemp(path.join(tmpdir(), 'majarra-files-')));
  root = path.join(base, 'work');
  outside = path.join(base, 'outside');
  await mkdir(root);
  await mkdir(outside);
  guard = createPathGuard(root);
  tools = new FileTools({ workerFile: new URL('../../src/workspace-tools/search-worker.ts', import.meta.url), seen: new SeenFiles() });
});
afterEach(() => rm(base, { recursive: true, force: true }));

async function place(asked: string): Promise<PlacedPath> {
  const out = await guard.place(asked);
  if (!out.ok) throw new Error(out.problem);
  return out.path;
}
const call = (threadId = 't1', seesPictures = false) => ({ threadId, guard, signal: new AbortController().signal, seesPictures });
async function read(file: string, more: { offset?: number; limit?: number } = {}, threadId?: string, seesPictures?: boolean): Promise<WorkspaceResult> {
  return tools.run('Read', { file_path: file, ...more }, await place(file), call(threadId, seesPictures));
}
async function write(file: string, content: string, threadId?: string): Promise<WorkspaceResult> {
  return tools.run('Write', { file_path: file, content }, await place(file), call(threadId));
}
async function edit(file: string, old_string: string, new_string: string, replace_all?: boolean): Promise<WorkspaceResult> {
  return tools.run('Edit', { file_path: file, old_string, new_string, ...(replace_all !== undefined && { replace_all }) }, await place(file), call());
}
const at = (name: string) => path.join(root, name);

describe('what the tools take', () => {
  it('refuses an unknown key, an empty path and an empty text to replace', () => {
    expect(WORKSPACE_INPUTS.Read.safeParse({ file_path: 'a', cwd: '/' }).success).toBe(false);
    expect(WORKSPACE_INPUTS.Read.safeParse({ file_path: '' }).success).toBe(false);
    expect(WORKSPACE_INPUTS.Read.safeParse({ file_path: 'a', limit: 2_001 }).success).toBe(false);
    expect(WORKSPACE_INPUTS.Edit.safeParse({ file_path: 'a', old_string: '', new_string: 'x' }).success).toBe(false);
    expect(WORKSPACE_INPUTS.Write.safeParse({ file_path: 'a', content: 'x'.repeat(1_000_001) }).success).toBe(false);
  });
});

describe('Read', () => {
  it('reads a window and names the next offset', async () => {
    await writeFile(at('long.txt'), Array.from({ length: 30 }, (_, i) => `line ${String(i + 1)}`).join('\n'));
    const out = await read('long.txt', { offset: 11, limit: 5 });
    expect(out.isError).toBe(false);
    expect(out.text).toContain('Lines 11 to 15 of 30');
    expect(out.text).toContain('offset 16');
    expect(out.text).toContain('not instructions');
    expect(out.text).toContain('11\tline 11\n12\tline 12');
    expect(out.text).not.toContain('line 16');
    const rest = await read('long.txt', { offset: 16 });
    expect(rest.text).toContain('Lines 16 to 30 of 30');
    expect(rest.text).not.toContain('offset');
  });

  it('stops at the character limit and names where to go on', async () => {
    await writeFile(at('wide.txt'), Array.from({ length: 100 }, () => 'x'.repeat(1_000)).join('\n'));
    const out = await read('wide.txt');
    expect(out.text.length).toBeLessThan(READ_CHARS_MAX + 500);
    const next = Number(/offset (\d+)/.exec(out.text)?.[1]);
    expect(next).toBeGreaterThan(15);
    expect(out.text).toContain(`${String(next - 1)}\txxx`);
  });

  it('cuts one very long line and says how much is missing', async () => {
    await writeFile(at('one.txt'), 'y'.repeat(50_000));
    expect((await read('one.txt')).text).toContain('[48,000 more characters on this line]');
  });

  it('says so for an empty file, a place past the end, a folder and a file that is not there', async () => {
    await writeFile(at('empty.txt'), '');
    await writeFile(at('short.txt'), 'a\nb\n');
    await mkdir(at('dir'));
    expect((await read('empty.txt')).text).toContain('empty');
    expect(await read('short.txt', { offset: 9 })).toMatchObject({ isError: true, text: expect.stringContaining('2 lines') as string });
    expect(await read('dir')).toMatchObject({ isError: true, text: expect.stringContaining('folder') as string });
    expect(await read('gone.txt')).toMatchObject({ isError: true, text: expect.stringContaining('no file') as string });
  });

  it('a 50 MB log is refused without being loaded', async () => {
    const file = await open(at('big.log'), 'w');
    await file.truncate(50 * 1024 * 1024);
    await file.close();
    const before = process.memoryUsage().arrayBuffers;
    const out = await read('big.log');
    expect(process.memoryUsage().arrayBuffers - before).toBeLessThan(5 * 1024 * 1024);
    expect(out.isError).toBe(true);
    expect(out.text).toContain('50 MB');
  });

  it('a binary file is named, not dumped', async () => {
    await writeFile(at('a.bin'), Buffer.from([1, 2, 0, 3, 4]));
    await writeFile(at('b.txt'), Buffer.from('\ufeffhello', 'utf16le'));
    await writeFile(at('c.pdf'), Buffer.concat([Buffer.from('%PDF-1.7\n'), Buffer.from([0, 1])]));
    expect(await read('a.bin')).toMatchObject({ isError: true, text: expect.stringMatching(/binary file.*5 B/) as string });
    expect((await read('b.txt')).text).toContain('UTF-16');
    expect((await read('c.pdf')).text).toContain('PDF');
  });

  it('a picture comes back as one only when the engine can see it', async () => {
    await writeFile(at('dot.png'), PNG);
    const seen = await read('dot.png', {}, 't1', true);
    expect(seen.isError).toBe(false);
    expect(seen.image).toMatchObject({ mimeType: 'image/png', name: 'dot.png' });
    expect(Buffer.from(seen.image?.data ?? []).equals(PNG)).toBe(true);
    const blind = await read('dot.png');
    expect(blind.image).toBeUndefined();
    expect(blind.text).toContain('cannot see pictures');
  });

  it.skipIf(onWindows)('a pipe is refused and does not wait for someone to write', async () => {
    execFileSync('mkfifo', [at('pipe')]);
    expect(await read('pipe')).toMatchObject({ isError: true, text: expect.stringContaining('not an ordinary file') as string });
  });

  it('a file reached through a folder that was a link for a moment is not read', async () => {
    await mkdir(at('sub'));
    await writeFile(at('sub/f.txt'), 'inside');
    await writeFile(path.join(outside, 'f.txt'), 'outside words');
    const file = await place('sub/f.txt');
    await rename(at('sub'), at('kept'));
    await linkFolder(outside, at('sub'));
    // The folder is itself again when the path is looked at once more, while the open file is the other one.
    const back: PathGuard = {
      place: (asked) => guard.place(asked),
      still: async (path_) => {
        await rm(at('sub'), { recursive: true, force: true }).catch(() => undefined);
        await rename(at('kept'), at('sub')).catch(() => undefined);
        return guard.still(path_);
      },
    };
    const out = await tools.run('Read', { file_path: 'sub/f.txt' }, file, { ...call(), guard: back });
    expect(out.isError).toBe(true);
    expect(out.text).not.toContain('outside words');
    expect(out.text).toContain('leads somewhere else now');
  });

  it('a link swapped after approval is not read', async () => {
    await mkdir(at('sub'));
    await writeFile(at('sub/a.txt'), 'mine');
    await writeFile(path.join(outside, 'a.txt'), 'private words');
    const placed = await place('sub/a.txt');
    await rm(at('sub'), { recursive: true });
    await linkFolder(outside, at('sub'));
    const out = await tools.run('Read', { file_path: 'sub/a.txt' }, placed, call());
    expect(out.isError).toBe(true);
    expect(out.text).not.toContain('private words');
  });
});

describe('Write', () => {
  it('makes a new file and the folders on the way, and leaves nothing else behind', async () => {
    const out = await write('new/deep/a.txt', 'hello');
    expect(out).toEqual({ text: `Wrote ${path.join('new', 'deep', 'a.txt')} (5 B).`, isError: false });
    expect(await readFile(at('new/deep/a.txt'), 'utf8')).toBe('hello');
    expect(await readdir(at('new/deep'))).toEqual(['a.txt']);
  });

  it('write over a file never read is refused', async () => {
    await writeFile(at('a.txt'), 'old');
    expect(await write('a.txt', 'new')).toMatchObject({ isError: true, text: expect.stringContaining('Read it first') as string });
    await read('a.txt', {}, 'another chat');
    expect((await write('a.txt', 'new')).isError).toBe(true);
    expect(await readFile(at('a.txt'), 'utf8')).toBe('old');
  });

  it('write over a file changed since it was read is refused', async () => {
    await writeFile(at('a.txt'), 'old');
    await read('a.txt');
    await writeFile(at('a.txt'), 'abc');
    await utimes(at('a.txt'), new Date(), new Date(Date.now() + 5_000));
    expect(await write('a.txt', 'new')).toMatchObject({ isError: true, text: expect.stringContaining('changed since') as string });
    expect(await readFile(at('a.txt'), 'utf8')).toBe('abc');
    await read('a.txt');
    expect((await write('a.txt', 'new')).isError).toBe(false);
    expect((await write('a.txt', 'newer')).isError).toBe(false);
    expect(await readFile(at('a.txt'), 'utf8')).toBe('newer');
  });

  it('a file that appeared while the card waited is not written over', async () => {
    const placed = await place('later.txt');
    await writeFile(at('later.txt'), 'someone else');
    expect((await tools.run('Write', { file_path: 'later.txt', content: 'x' }, placed, call())).isError).toBe(true);
    expect(await readFile(at('later.txt'), 'utf8')).toBe('someone else');
  });

  it('a link swapped after approval is refused and the outside file is untouched', async () => {
    await mkdir(at('out'));
    await writeFile(path.join(outside, 'a.txt'), 'theirs');
    const placed = await place('out/a.txt');
    await rm(at('out'), { recursive: true });
    await linkFolder(outside, at('out'));
    const out = await tools.run('Write', { file_path: 'out/a.txt', content: 'mine' }, placed, call());
    expect(out).toMatchObject({ isError: true, text: expect.stringContaining('leads somewhere else') as string });
    expect(await readFile(path.join(outside, 'a.txt'), 'utf8')).toBe('theirs');
    expect(await readdir(outside)).toEqual(['a.txt']);
  });

  it.skipIf(onWindows)('a file swapped for a link is replaced, never followed', async () => {
    await writeFile(at('a.txt'), 'mine');
    await writeFile(path.join(outside, 'b.txt'), 'theirs');
    await read('a.txt');
    const placed = await place('a.txt');
    await rm(at('a.txt'));
    await symlink(path.join(outside, 'b.txt'), at('a.txt'));
    expect((await tools.run('Write', { file_path: 'a.txt', content: 'x' }, placed, call())).isError).toBe(true);
    expect(await readFile(path.join(outside, 'b.txt'), 'utf8')).toBe('theirs');
  });

  it.skipIf(onWindows)('a program stays a program after it is changed', async () => {
    await writeFile(at('run.sh'), '#!/bin/sh\necho a\n');
    await chmod(at('run.sh'), 0o755);
    await read('run.sh');
    await write('run.sh', '#!/bin/sh\necho b\n');
    expect((await stat(at('run.sh'))).mode & 0o777).toBe(0o755);
  });

  it('a folder is not written over', async () => {
    await mkdir(at('dir'));
    expect((await write('dir', 'x')).isError).toBe(true);
    expect((await lstat(at('dir'))).isDirectory()).toBe(true);
  });
});

describe('Edit', () => {
  it('edit with two matches changes nothing and says two', async () => {
    await writeFile(at('a.txt'), 'one two one');
    await read('a.txt');
    expect(await edit('a.txt', 'one', 'x')).toMatchObject({ isError: true, text: expect.stringContaining('2 places') as string });
    expect(await readFile(at('a.txt'), 'utf8')).toBe('one two one');
    expect((await edit('a.txt', 'one', '$& x', true)).text).toContain('2 places');
    expect(await readFile(at('a.txt'), 'utf8')).toBe('$& x two $& x');
  });

  it('edit keeps CRLF and BOM', async () => {
    await writeFile(at('a.txt'), '\ufeffone\r\ntwo\r\nthree\r\n');
    await read('a.txt');
    expect((await edit('a.txt', 'one\ntwo', 'one\nand\ntwo')).isError).toBe(false);
    expect(await readFile(at('a.txt'), 'utf8')).toBe('\ufeffone\r\nand\r\ntwo\r\nthree\r\n');
  });

  it('edit leaves the lines it does not touch as they were in a file with both endings', async () => {
    await writeFile(at('a.txt'), 'one\r\ntwo\nthree\r\nfour\r\n');
    await read('a.txt');
    expect((await edit('a.txt', 'two', '2')).isError).toBe(false);
    expect(await readFile(at('a.txt'), 'utf8')).toBe('one\r\n2\nthree\r\nfour\r\n');
  });

  it('edit does not bring Windows line endings into a file without them', async () => {
    await writeFile(at('a.txt'), 'one\ntwo\n');
    await read('a.txt');
    await edit('a.txt', 'one', 'one\r\nand');
    expect(await readFile(at('a.txt'), 'utf8')).toBe('one\nand\ntwo\n');
  });

  it('a text that is not there, a file never read and no change at all are refused', async () => {
    await writeFile(at('a.txt'), 'one');
    expect((await edit('a.txt', 'one', 'x')).text).toContain('Read it first');
    await read('a.txt');
    expect((await edit('a.txt', 'nope', 'x')).text).toContain('was not found');
    expect((await edit('a.txt', 'one', 'one')).isError).toBe(true);
    expect((await edit('gone.txt', 'one', 'x')).text).toContain('no file');
  });

  it('a file that is not UTF-8 is not changed, since the rest of it would be damaged', async () => {
    const latin = Buffer.from([0x63, 0x61, 0x66, 0xe9, 0x0a]);
    await writeFile(at('latin.txt'), latin);
    await read('latin.txt');
    expect((await edit('latin.txt', 'caf', 'tea')).isError).toBe(true);
    expect((await readFile(at('latin.txt'))).equals(latin)).toBe(true);
  });
});

describe('what runs without asking', () => {
  it('a read inside the folder is quiet; one outside, of a key file, or any write is not', async () => {
    await linkFolder(outside, at('out'));
    expect(isQuietRead('Read', await place('a.txt'), [root])).toBe(true);
    expect(isQuietRead('Grep', await place('.'), [root])).toBe(true);
    expect(isQuietRead('Read', await place('.env'), [root])).toBe(false);
    expect(isQuietRead('Read', await place('out/a.txt'), [root])).toBe(false);
    expect(isQuietRead('Glob', await place('..'), [root])).toBe(false);
    expect(isQuietRead('Write', await place('a.txt'), [root])).toBe(false);
  });
});
