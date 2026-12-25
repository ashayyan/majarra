import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AttachmentStore } from '@majarra/core';
import { ATTACH_FILE_BYTES_MAX } from '@majarra/shared';
import {
  createAttachmentPicker,
  createDropAttacher,
  createUrlAttacher,
  walkFolder,
  FOLDER_WALK_MAX,
  type AttachmentPickerDeps,
} from '../src/attachment-dialog.js';
import { createDefaultHandlers } from '../src/handlers.js';

const utf8 = (s: string) => new TextEncoder().encode(s);
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]);
const THUMB = 'data:image/png;base64,iVBORw0KGgo=';
const thumbnail = vi.fn(() => ({ dataUrl: THUMB, width: 640, height: 480 }));

let temp: string | null = null;
afterEach(async () => {
  if (temp) await rm(temp, { recursive: true, force: true });
  temp = null;
});

async function folder(files: Record<string, string>): Promise<string> {
  temp = await mkdtemp(path.join(tmpdir(), 'majarra-attach-'));
  const root = path.join(temp, 'project');
  for (const [rel, text] of Object.entries(files)) {
    await mkdir(path.dirname(path.join(root, rel)), { recursive: true });
    await writeFile(path.join(root, rel), text);
  }
  return root;
}

function deps(paths: string[], store = new AttachmentStore(), extra: Partial<AttachmentPickerDeps> = {}): AttachmentPickerDeps {
  return {
    showOpenDialog: vi.fn(async () => ({ canceled: false, filePaths: paths })),
    fileSize: async (p: string) => (p.endsWith('.png') ? PNG.byteLength : 5),
    readFile: async (p: string) => (p.endsWith('.png') ? PNG : utf8('hello')),
    store,
    defaultDir: () => '/home/a',
    thumbnail,
    ...extra,
  };
}

describe('walkFolder (composer audit)', () => {
  it('lists files with sizes as folder/inner paths, and skips node_modules and what is inside .git, keeping the .git mark', async () => {
    const root = await folder({ 'a.md': 'hi', 'src/b.ts': 'x', 'node_modules/p/index.js': 'y', '.git/config': '[core]' });
    const entries = await walkFolder(root);
    expect(entries.map((e) => e.rel).sort()).toEqual(['.git', 'a.md', 'src/b.ts']);
    expect(entries.find((e) => e.rel === 'a.md')?.size).toBe(2);
  });

  it('stops at the limit', async () => {
    // A small limit keeps the folder small: writing hundreds of files is slow on Windows runners.
    const files = Object.fromEntries(Array.from({ length: 15 }, (_, i) => [`f${i}.txt`, 'x']));
    const root = await folder(files);
    expect(await walkFolder(root, 10)).toHaveLength(10);
    expect(FOLDER_WALK_MAX).toBe(500);
  });
});

describe('attach a folder from main’s dialog (composer audit)', () => {
  it('asks for one folder, then keeps it as a listing plus its text, never a path', async () => {
    const root = await folder({ 'README.md': '# Project', 'src/app.ts': 'export {}', '.git/HEAD': 'ref' });
    const store = new AttachmentStore();
    const d = deps([root], store);
    const pick = createAttachmentPicker(d);
    const answer = await pick({ folder: true });
    expect(d.showOpenDialog).toHaveBeenCalledWith(expect.objectContaining({ properties: ['openDirectory'], title: 'Attach a folder' }));
    expect(answer.files).toEqual([{ id: expect.any(String), name: 'project', kind: 'repo' }]);
    const text = store.read([answer.files[0]?.id ?? '']).text;
    expect(text).toContain('File: project/README.md\n# Project');
    expect(text).toContain('project/src/app.ts');
    expect(text).not.toContain(root);
  });

  it('an empty folder is refused as empty', async () => {
    const root = await folder({});
    await mkdir(root, { recursive: true });
    const answer = await createAttachmentPicker(deps([root]))({ folder: true });
    expect(answer).toEqual({ files: [], refused: [{ name: 'project', reason: 'empty' }] });
  });
});

describe('attach an image (composer audit)', () => {
  it('a picked image is kept named, with a thumbnail main made and its pixel size', async () => {
    const store = new AttachmentStore();
    const answer = await createAttachmentPicker(deps(['/home/a/cat.png'], store))();
    expect(answer.files).toEqual([{ id: expect.any(String), name: 'cat.png', kind: 'image', thumb: THUMB, size: 11 }]);
    expect(store.read([answer.files[0]?.id ?? '']).text).toContain('640×480');
  });

  it('a thumbnail that is not a small png or jpeg data address is left off', async () => {
    const answer = await createAttachmentPicker(deps(['/home/a/cat.png'], new AttachmentStore(), { thumbnail: () => ({ dataUrl: 'data:image/svg+xml;base64,PHN2Zz4=', width: 1, height: 1 }) }))();
    expect(answer.files[0]).not.toHaveProperty('thumb');
  });
});

describe('dropped and pasted items (composer audit)', () => {
  it('keeps loose files and images one by one, and a dropped folder as one item', async () => {
    const store = new AttachmentStore();
    const drop = createDropAttacher({ store, thumbnail });
    const answer = await drop([
      { path: 'image.png', size: PNG.byteLength, bytes: PNG },
      { path: 'note.txt', size: 2, bytes: utf8('hi') },
      { path: 'site/index.html', size: 6, bytes: utf8('<p>x</p>') },
      { path: 'site/big.zip', size: 9_000_000 },
    ]);
    expect(answer.files.map((f) => [f.name, f.kind ?? 'file'])).toEqual([
      ['image.png', 'image'],
      ['note.txt', 'file'],
      ['site', 'folder'],
    ]);
    expect(answer.files[0]?.thumb).toBe(THUMB);
    expect(store.read([answer.files[2]?.id ?? '']).text).toContain('- site/big.zip (8.6 MB)');
  });

  it('names a loose file that came without its bytes as too large or unreadable', async () => {
    const drop = createDropAttacher({ store: new AttachmentStore(), thumbnail });
    expect(await drop([{ path: 'film.mp4', size: ATTACH_FILE_BYTES_MAX + 1 }, { path: 'x.txt', size: 3 }])).toEqual({
      files: [],
      refused: [
        { name: 'film.mp4', reason: 'too_large' },
        { name: 'x.txt', reason: 'unreadable' },
      ],
    });
  });
});

describe('attach an address (composer audit)', () => {
  it('keeps a page main read and names a refused address', async () => {
    const store = new AttachmentStore();
    const read = vi.fn(async (url: string) =>
      url.includes('ok') ? ({ ok: true, kind: 'page', name: 'example.com/ok', text: 'Address: x\n\nhello' } as const) : ({ ok: false, reason: 'not_public' } as const),
    );
    const attach = createUrlAttacher({ store, read });
    const ok = await attach('https://example.com/ok');
    expect(ok.files).toEqual([{ id: expect.any(String), name: 'example.com/ok', kind: 'page' }]);
    expect(await attach('http://10.0.0.1/\u0007x')).toEqual({ files: [], refused: [{ name: 'http://10.0.0.1/ x', reason: 'not_public' }] });
  });
});

describe('attach channels (composer audit)', () => {
  it('pass the folder flag, the address and the drop to main’s attachers, and refuse where none is set', async () => {
    const pick = vi.fn(async () => ({ files: [], refused: [] }));
    const url = vi.fn(async () => ({ files: [], refused: [] }));
    const drop = vi.fn(async () => ({ files: [], refused: [] }));
    const handlers = createDefaultHandlers({
      appVersion: '0.0.0',
      attachments: { pick, url, drop, read: () => ({ source: 's', text: 't' }), pictures: () => [], forget: () => undefined },
    });
    await handlers['attach.pick']({ folder: true });
    expect(pick).toHaveBeenCalledWith({ folder: true });
    await handlers['attach.url']({ url: 'https://example.com' });
    expect(url).toHaveBeenCalledWith('https://example.com');
    const entries = [{ path: 'a.txt', size: 1, bytes: utf8('a') }];
    await handlers['attach.drop']({ entries });
    expect(drop).toHaveBeenCalledWith(entries);
    const bare = createDefaultHandlers({ appVersion: '0.0.0' });
    await expect(bare['attach.url']({ url: 'https://example.com' })).rejects.toThrow();
    await expect(bare['attach.drop']({ entries })).rejects.toThrow();
  });
});
