import { describe, expect, it } from 'vitest';
import { folderRootId, libraryRequestSchemas, libraryResponseSchemas } from '../src/library.js';
import { AT, ID, checkChannels } from './channel-table.js';

const words = { title: 'Plan', blocks: [{ kind: 'paragraph', text: 'First' }] };

describe('library requests', () => {
  checkChannels(libraryRequestSchemas, {
    'library.list': { good: { find: 'plan', kind: 'document', botId: ID, before: AT }, bad: { before: 'yesterday' } },
    'library.act': { good: { id: ID, action: 'reveal' }, bad: { id: ID, action: 'open' } },
    'folder.roots': { good: { threadId: null }, bad: {} },
    'folder.add': { good: {}, bad: { path: 'C:\\work' } },
    'folder.remove': { good: { id: ID }, bad: { id: 'work' } },
    'folder.list': { good: { root: 'work', path: '' }, bad: { root: 'C:\\', path: '' } },
    'folder.act': { good: { root: `chat:${ID}`, path: 'a.txt', action: 'rename', name: 'b.txt' }, bad: { root: 'work', path: '', action: 'trash' } },
    'documents.preview': { good: { id: ID, words }, bad: { id: ID } },
  });

  it('names a folder by its root, never by a path of its own', () => {
    for (const good of ['work', `chat:${ID}`, ID]) expect(folderRootId.safeParse(good).success).toBe(true);
    for (const bad of ['/etc', '..', 'chat:../x', '']) expect(folderRootId.safeParse(bad).success).toBe(false);
  });

  it('a new name is asked for only when renaming', () => {
    expect(libraryRequestSchemas['folder.act'].safeParse({ root: 'work', path: 'a', action: 'rename' }).success).toBe(false);
    expect(libraryRequestSchemas['folder.act'].safeParse({ root: 'work', path: 'a', action: 'trash', name: 'b' }).success).toBe(false);
  });
});

describe('library answers', () => {
  const item = { id: ID, kind: 'sheet', title: 'Budget', name: 'budget.xlsx', source: 'file', botId: null, threadId: ID, bytes: 10, at: AT, kept: false, missing: false, words: false };

  it('never carry a path', () => {
    const list = libraryResponseSchemas['library.list'];
    expect(list.safeParse({ items: [item, { ...item, source: 'board', boardId: ID }], more: false }).success).toBe(true);
    expect(list.safeParse({ items: [{ ...item, path: 'C:\\a.xlsx' }], more: false }).success).toBe(false);
  });

  it('a preview is a frame of the app, or a problem', () => {
    const preview = libraryResponseSchemas['documents.preview'];
    expect(preview.safeParse({ url: `app://majarra/frames/${ID}.pdf` }).success).toBe(true);
    expect(preview.safeParse({ url: 'https://example.com/a.pdf' }).success).toBe(false);
    expect(Object.keys(libraryResponseSchemas).sort()).toEqual(Object.keys(libraryRequestSchemas).sort());
  });
});
