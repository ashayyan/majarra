/** `@` in the message box: files of the chat's own folder by name, attached by an id main remembers. */
import { mkdir, mkdtemp, rename, rm, symlink, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { AttachmentNotFoundError, AttachmentStore } from '@majarra/core';
import { createFileFinder } from '../src/attachment-dialog.js';

const chat = 'chat-a';
let root: string;
let home: string;
let outside: string;
let store: AttachmentStore;
let folder: { dir: string; own: boolean } | null;
let finder: ReturnType<typeof createFileFinder>;

const put = async (dir: string, rel: string, text = rel): Promise<void> => {
  await mkdir(path.dirname(path.join(dir, rel)), { recursive: true });
  await writeFile(path.join(dir, rel), text);
};
const names = async (query: string): Promise<string[]> => (await finder.find({ threadId: chat, query })).files.map((f) => f.name);

beforeEach(async () => {
  root = await mkdtemp(path.join(os.tmpdir(), 'majarra-find-'));
  home = path.join(root, 'home');
  outside = path.join(root, 'outside');
  for (const rel of ['readme.md', 'src/read.ts', 'src/deep/Other.ts', '.git/config', 'node_modules/read/index.js', 'worktrees/other/read.md', 'handovers/b/read.md']) await put(home, rel);
  await put(outside, 'secret-read.md', 'outside words');
  store = new AttachmentStore();
  folder = { dir: home, own: false };
  finder = createFileFinder({ store, folderFor: () => folder });
});
afterEach(() => rm(root, { recursive: true, force: true }));

describe('attach.find', () => {
  it('finds by name, best match first, and leaves out git, packages and what belongs to other chats', async () => {
    expect(await names('read')).toEqual(['readme.md', 'src/read.ts']);
    expect(await names('SRC other')).toEqual(['src/deep/Other.ts']);
    expect(await names('config')).toEqual([]);
    expect(await names('')).toEqual(['readme.md', 'src/read.ts', 'src/deep/Other.ts']);
  });

  it("in a chat's own copy a folder named worktrees is one like any other", async () => {
    folder = { dir: home, own: true };
    expect(await names('worktrees')).toEqual(['worktrees/other/read.md']);
  });

  it('answers nothing for a chat with no folder on this PC', async () => {
    folder = null;
    expect(await names('read')).toEqual([]);
  });

  it('does not show or follow a link that leaves the folder', async () => {
    await symlink(path.join(outside, 'secret-read.md'), path.join(home, 'link-read.md'));
    await symlink(outside, path.join(home, 'linked'));
    expect(await names('secret')).toEqual([]);
    expect(await names('link')).toEqual([]);
  });

  it('gives an id, never where the file is, and the same id for the same file', async () => {
    const first = await finder.find({ threadId: chat, query: 'read.ts' });
    expect(JSON.stringify(first)).not.toContain(root);
    expect(await finder.find({ threadId: chat, query: 'read.ts' })).toEqual(first);
  });
});

describe('attach.file', () => {
  const refOf = async (query: string): Promise<string> => (await finder.find({ threadId: chat, query })).files[0]?.ref ?? '';

  it('keeps the words of the file', async () => {
    const { files } = await finder.attach({ threadId: chat, ref: await refOf('read.ts') });
    expect(files).toEqual([{ id: expect.any(String) as string, name: 'read.ts', size: 11 }]);
    expect(store.read([files[0]?.id ?? '']).text).toContain('src/read.ts');
  });

  it('refuses an id it did not give, or gave to another chat', async () => {
    const ref = await refOf('read.ts');
    await expect(finder.attach({ threadId: chat, ref: '0f8fad5b-d9cb-469f-a165-70867728950e' })).rejects.toThrow(AttachmentNotFoundError);
    await expect(finder.attach({ threadId: 'chat-b', ref })).rejects.toThrow(AttachmentNotFoundError);
  });

  it('refuses a file replaced by a link to outside, its folder too, and one that is gone', async () => {
    const refused = [{ name: 'read.ts', reason: 'unreadable' }];
    const ref = await refOf('read.ts');
    const file = path.join(home, 'src/read.ts');
    await rm(file);
    expect(await finder.attach({ threadId: chat, ref })).toEqual({ files: [], refused });
    await symlink(path.join(outside, 'secret-read.md'), file);
    expect(await finder.attach({ threadId: chat, ref })).toEqual({ files: [], refused });
    await rename(path.join(home, 'src'), path.join(home, 'old'));
    await put(outside, 'read.ts');
    await symlink(outside, path.join(home, 'src'));
    expect(await finder.attach({ threadId: chat, ref })).toEqual({ files: [], refused });
  });

  it('refuses it once the chat works in another folder', async () => {
    const ref = await refOf('read.ts');
    folder = { dir: outside, own: true };
    await put(outside, 'src/read.ts');
    expect((await finder.attach({ threadId: chat, ref })).files).toEqual([]);
  });
});
