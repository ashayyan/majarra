/** The workspace is shared: a chat without a copy of its own never works in the copies and notes of the others. */
import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { PreparedCall } from '../../src/index.js';
import { workspaceOn } from '../api/workspace.js';

let work: string;
beforeEach(async () => {
  work = await realpath(await mkdtemp(path.join(tmpdir(), 'majarra-shared-')));
  for (const dir of ['src', 'src/worktrees', 'worktrees/theirs', 'worktrees/mine', 'handovers/theirs']) {
    await mkdir(path.join(work, dir), { recursive: true });
    await writeFile(path.join(work, dir, 'a.txt'), `lantern in ${dir}`);
  }
});
afterEach(() => rm(work, { recursive: true, force: true }));

const prepare = (folder: string, name: string, args: unknown): Promise<PreparedCall | { problem: string }> => workspaceOn(folder, {}, work).tools.prepare('t', name, args);
const run = async (folder: string, name: string, args: unknown): Promise<string> => {
  const call = await prepare(folder, name, args);
  return 'problem' in call ? call.problem : (await call.run(new AbortController().signal)).text;
};

describe('the copies and notes of other chats', () => {
  it.each([
    ['Read', { file_path: 'worktrees/theirs/a.txt' }],
    ['Write', { file_path: 'worktrees/theirs/b.txt', content: 'x' }],
    ['Edit', { file_path: 'handovers/theirs/a.txt', old_string: 'lantern', new_string: 'x' }],
    ['Glob', { pattern: '*', path: 'worktrees' }],
    ['Grep', { pattern: 'lantern', path: 'src/../worktrees/theirs' }],
  ])('%s is not even asked about there', async (name, args) => {
    expect(await prepare(work, name, args)).toEqual({ problem: `${name} did nothing: that place belongs to another chat.` });
    expect(await readFile(path.join(work, 'handovers/theirs/a.txt'), 'utf8')).toBe('lantern in handovers/theirs');
  });

  it('a search of the whole workspace leaves them out', async () => {
    for (const [name, args] of [['Glob', { pattern: '**/*.txt' }], ['Grep', { pattern: 'lantern' }]] as const) {
      const found = await run(work, name, args);
      expect(found, name).toContain(path.join('src', 'a.txt'));
      expect(found, name).toContain(path.join('src', 'worktrees', 'a.txt'));
      expect(found, name).not.toMatch(/theirs|mine/);
    }
  });

  it('a chat works in its own copy as ever, and asks before it leaves it', async () => {
    const mine = path.join(work, 'worktrees', 'mine');
    expect(await run(mine, 'Read', { file_path: 'a.txt' })).toContain('lantern in worktrees/mine');
    expect(await prepare(mine, 'Read', { file_path: 'a.txt' })).toMatchObject({ quiet: true });
    expect(await prepare(mine, 'Read', { file_path: '../../src/a.txt' })).toMatchObject({ quiet: false });
    expect(await prepare(mine, 'Read', { file_path: '../theirs/a.txt' })).toEqual({ problem: 'Read did nothing: that place belongs to another chat.' });
  });
});
