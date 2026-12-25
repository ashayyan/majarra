import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { ChatToolChoices } from '@majarra/core';
import { createChatTools, FileViewService, FrameStore, isFrameUrl, isInside, VIZ_FRAME_POLICY, fileViewFormatOf, type FileFs } from '../src/composer.js';
import { createDropAttacher } from '../src/attachment-dialog.js';
import { AttachmentStore } from '@majarra/core';
import type { SheetBookView } from '@majarra/shared';

const PNG = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const ID = '3f2504e0-4f89-41d3-9a0c-0305e82c3301';
const BOOK = '5b0c7c62-6f5b-4e0e-9f43-0d6c5b1f1a11';
const ROOT = path.resolve('/work/chat');

/** An in-memory disk: path → text and mtime. */
function memoryFs(files: Record<string, string>): FileFs & { files: Map<string, { text: string; mtimeMs: number }> } {
  const map = new Map(Object.entries(files).map(([p, text]) => [path.resolve(p), { text, mtimeMs: 1 }]));
  return {
    files: map,
    lstat: async (p) => {
      const f = map.get(path.resolve(p));
      if (!f) throw new Error('ENOENT');
      return { isFile: () => true, isSymbolicLink: () => false, size: Buffer.byteLength(f.text), mtimeMs: f.mtimeMs };
    },
    readFile: async (p) => {
      const f = map.get(path.resolve(p));
      if (!f) throw new Error('ENOENT');
      return new TextEncoder().encode(f.text);
    },
    writeFile: async (p, text) => {
      const old = map.get(path.resolve(p));
      map.set(path.resolve(p), { text, mtimeMs: (old?.mtimeMs ?? 0) + 1 });
    },
    realpath: async (p) => {
      const r = path.resolve(p);
      if (r !== ROOT && !map.has(r)) throw new Error('ENOENT');
      return r;
    },
  };
}

const bookOf = (name: string, savesAs: boolean): SheetBookView => ({
  token: BOOK, name, kind: 'csv', rev: 0, tabs: [], dirty: false, savesAs, readOnly: false, draftKept: false, undo: false, redo: false, moves: [], clashes: [], notes: [],
});

/** Spreadsheets that open whatever they are given; `asked` holds what that was. */
function sheets(asked: unknown[] = []): ConstructorParameters<typeof FileViewService>[0]['sheets'] {
  return {
    openPath: (at, threadId) => {
      asked.push({ at, threadId });
      return Promise.resolve({ ok: true, book: bookOf(path.basename(at), false), bytes: 7 });
    },
    openBytes: (name, bytes, threadId) => {
      asked.push({ name, bytes: bytes.byteLength, threadId });
      return Promise.resolve({ ok: true, book: bookOf(name, true), bytes: bytes.byteLength });
    },
  };
}

function service(fs: FileFs, extra: Partial<ConstructorParameters<typeof FileViewService>[0]> = {}) {
  let n = 0;
  return new FileViewService({
    frames: new FrameStore(),
    folderFor: () => ROOT,
    showOpenDialog: async () => ({ canceled: true, filePaths: [] }),
    showSaveDialog: async () => ({ canceled: true }),
    defaultDir: () => '/docs',
    sheets: sheets(),
    toOpen: () => Promise.resolve({ ok: false, problem: 'gone' }),
    fs,
    newId: () => `00000000-0000-4000-8000-${String(++n).padStart(12, '0')}`,
    ...extra,
  });
}

describe('frames for a bot visual and a PDF', () => {
  it('serves HTML under a sandboxed policy with no network, and nothing else under /frames/', async () => {
    const frames = new FrameStore({ newId: () => ID });
    const url = frames.put({ kind: 'html', html: '<b>hi</b>' });
    expect(url).toBe(`app://majarra/frames/${ID}`);
    expect(isFrameUrl(url)).toBe(true);
    const res = frames.response(url);
    expect(await res?.text()).toBe('<b>hi</b>');
    const policy = res?.headers.get('content-security-policy') ?? '';
    expect(policy).toBe(VIZ_FRAME_POLICY);
    expect(policy).toContain("connect-src 'none'");
    expect(policy).toContain('sandbox allow-scripts');
    expect(policy).not.toContain('allow-same-origin');
    expect(frames.response(`app://majarra/frames/${ID}.pdf`)?.status).toBe(404);
    expect(frames.response('app://majarra/frames/../index.html')?.status).toBe(404);
    expect(frames.response('app://majarra/index.html')).toBeNull();
  });

  it('serves a picture by its own kind and lets it do nothing', async () => {
    const frames = new FrameStore({ newId: () => ID });
    for (const [format, end, type] of [['PNG', 'png', 'image/png'], ['JPEG', 'jpg', 'image/jpeg'], ['WebP', 'webp', 'image/webp']] as const) {
      const url = frames.put({ kind: 'image', format, bytes: PNG });
      expect(url).toBe(`app://majarra/frames/${ID}.${end}`);
      expect(isFrameUrl(url)).toBe(true);
      const res = frames.response(url);
      expect(res?.headers.get('content-type')).toBe(type);
      expect(res?.headers.get('content-security-policy')).toBe("default-src 'none'; sandbox");
      expect(res?.headers.get('x-content-type-options')).toBe('nosniff');
      expect(new Uint8Array((await res?.arrayBuffer()) ?? new ArrayBuffer(0))).toEqual(PNG);
      expect(frames.response(`app://majarra/frames/${ID}`)?.status).toBe(404);
      expect(frames.response(`app://majarra/frames/${ID}.pdf`)?.status).toBe(404);
    }
    expect(isFrameUrl(`app://majarra/frames/${ID}.svg`)).toBe(false);
  });
});

describe('the file viewer', () => {
  it('knows the formats it opens', () => {
    for (const name of ['a.CSV', 'a.tsv', 'a.xlsx', 'a.xlsm']) expect(fileViewFormatOf(name)).toBe('sheet');
    for (const name of ['a.PNG', 'a.jpg', 'a.jpeg', 'a.webp']) expect(fileViewFormatOf(name)).toBe('image');
    for (const name of ['a.svg', 'a.gif', 'a.xls']) expect(fileViewFormatOf(name)).toBeNull();
    expect(fileViewFormatOf('notes.md')).toBe('markdown');
    expect(fileViewFormatOf('x.pdf')).toBe('pdf');
    expect(fileViewFormatOf('run.exe')).toBeNull();
  });

  it('opens a path a reply named only inside the chat folder', async () => {
    const fs = memoryFs({ '/work/chat/out/data.txt': 'a,b\n1,2', '/etc/passwd': 'root' });
    const view = service(fs);
    const ok = await view.openNamed(ID, 'out/data.txt');
    expect(ok).toMatchObject({ ok: true, file: { name: 'data.txt', format: 'text', text: 'a,b\n1,2', canSave: true, savesAs: false } });
    expect(await view.openNamed(ID, '../../etc/passwd')).toEqual({ ok: false, problem: 'outside' });
    expect(await view.openNamed(ID, '/etc/passwd')).toEqual({ ok: false, problem: 'outside' });
    expect(isInside('/a/b', '/a/bc')).toBe(false);
  });

  it('saves back, and refuses when the file changed on disk since it opened', async () => {
    const fs = memoryFs({ '/work/chat/t.txt': 'a\n1' });
    const view = service(fs);
    const opened = await view.openNamed(ID, 't.txt');
    if (!opened.ok) throw new Error('not opened');
    expect(await view.save(opened.file.token, 'a\n2')).toMatchObject({ ok: true });
    expect(fs.files.get(path.resolve('/work/chat/t.txt'))?.text).toBe('a\n2');
    fs.files.set(path.resolve('/work/chat/t.txt'), { text: 'someone else', mtimeMs: 99 });
    expect(await view.save(opened.file.token, 'a\n3')).toEqual({ ok: false, problem: 'changed' });
    expect(await view.save('00000000-0000-4000-8000-999999999999', 'x')).toEqual({ ok: false, problem: 'gone' });
  });

  it('opens a dropped file from its chip, and asks where to save it', async () => {
    const store = new AttachmentStore();
    const fs = memoryFs({});
    let asked = '';
    const view = service(fs, {
      showSaveDialog: async (o) => {
        asked = o.defaultPath;
        return { canceled: false, filePath: '/docs/out.txt' };
      },
    });
    const drop = createDropAttacher({ store, remember: (id, source) => view.remember(id, source) });
    const picked = await drop([{ path: 'résumé.txt', size: 7, bytes: new TextEncoder().encode('é,ü\n1,2') }]);
    const id = picked.files[0]?.id ?? '';
    expect(picked.files[0]?.size).toBe(new TextEncoder().encode('é,ü\n1,2').byteLength);
    const opened = await view.openAttachment(id);
    if (!opened.ok) throw new Error('not opened');
    expect(opened.file).toMatchObject({ text: 'é,ü\n1,2', savesAs: true });
    expect(await view.save(opened.file.token, 'x,y')).toMatchObject({ ok: true });
    expect(asked).toBe(path.join('/docs', 'résumé.txt'));
    expect(fs.files.get(path.resolve('/docs/out.txt'))?.text).toBe('x,y');
  });

  it('writes text only to a name that text belongs in', async () => {
    let filePath = '';
    const fs = memoryFs({});
    const view = service(fs, { showSaveDialog: async () => ({ canceled: false, filePath }) });
    view.remember(ID, { name: 'a.txt', bytes: new TextEncoder().encode('one') });
    const opened = await view.openAttachment(ID);
    if (!opened.ok) throw new Error('not opened');
    for (filePath of ['/docs/a.xlsx', '/docs/a.png', '/docs/a.pdf', '/docs/a.exe']) {
      expect(await view.save(opened.file.token, 'x'), filePath).toEqual({ ok: false, problem: 'not_supported' });
    }
    filePath = '/docs/a.csv';
    expect(await view.save(opened.file.token, 'x')).toMatchObject({ ok: true });
    expect([...fs.files.keys()]).toEqual([path.resolve('/docs/a.csv')]);
  });

  it('opens a spreadsheet as an open book, for the chat it is in', async () => {
    const asked: unknown[] = [];
    const picked = path.resolve('/docs/b.xlsx');
    const view = service(memoryFs({ '/work/chat/out/data.csv': 'a,b\n1,2', '/docs/b.xlsx': 'zip' }), {
      sheets: sheets(asked),
      showOpenDialog: async () => ({ canceled: false, filePaths: [picked] }),
    });
    expect(await view.openNamed(ID, 'out/data.csv')).toEqual({
      ok: true,
      file: { token: BOOK, name: 'data.csv', format: 'sheet', bytes: 7, text: '', canSave: true, savesAs: false, book: bookOf('data.csv', false) },
    });
    expect(await view.pick()).toMatchObject({ ok: true, file: { format: 'sheet', name: 'b.xlsx' } });
    view.remember(ID, { name: 'dropped.xlsx', bytes: new Uint8Array(3) });
    expect(await view.openAttachment(ID)).toMatchObject({ ok: true, file: { format: 'sheet', savesAs: true, bytes: 3 } });
    expect(asked).toEqual([
      { at: path.resolve('/work/chat/out/data.csv'), threadId: ID },
      { at: picked, threadId: null },
      { name: 'dropped.xlsx', bytes: 3, threadId: null },
    ]);
  });

  it('says why a spreadsheet does not open', async () => {
    const no = () => Promise.resolve({ ok: false as const, problem: 'locked_file' as const });
    const view = service(memoryFs({ '/work/chat/a.xlsx': 'zip' }), { sheets: { openPath: no, openBytes: no } });
    expect(await view.openNamed(ID, 'a.xlsx')).toEqual({ ok: false, problem: 'locked_file' });
  });

  it('the viewer serves a picture in the strict frame and refuses SVG', async () => {
    const fs = memoryFs({ '/work/chat/a.svg': '<svg/>', '/work/chat/fake.png': '<svg onload="x()"/>', '/work/chat/a.png': 'x' });
    const read = fs.readFile;
    const view = service({ ...fs, readFile: (p) => (p.endsWith('a.png') ? Promise.resolve(PNG) : read(p)) });
    expect(await view.openNamed(ID, 'a.svg')).toEqual({ ok: false, problem: 'not_supported' });
    expect(await view.openNamed(ID, 'fake.png')).toEqual({ ok: false, problem: 'unreadable' });
    const opened = await view.openNamed(ID, 'a.png');
    if (!opened.ok) throw new Error(opened.problem);
    expect(opened.file).toMatchObject({ format: 'image', text: '', canSave: false, savesAs: false });
    expect(opened.file.frameUrl).toMatch(/\.png$/);
    expect(await view.save(opened.file.token, 'x')).toEqual({ ok: false, problem: 'not_supported' });
  });

  it('opens what the library or a folder holds, where main finds it', async () => {
    const asked: unknown[] = [];
    const chat = '6b0c7c62-6f5b-4e0e-9f43-0d6c5b1f1a12';
    const view = service(memoryFs({ '/work/chat/a.md': '# A', '/work/chat/b.csv': 'a' }), {
      sheets: sheets(asked),
      toOpen: (of) => Promise.resolve('libraryId' in of ? { ok: true, path: path.resolve('/work/chat/a.md'), threadId: null } : of.path === 'gone.md' ? { ok: false, problem: 'gone' } : { ok: true, path: path.resolve('/work/chat/b.csv'), threadId: chat }),
    });
    expect(await view.openKept({ libraryId: ID })).toMatchObject({ ok: true, file: { format: 'markdown', text: '# A' } });
    expect(await view.openKept({ root: 'work', path: 'gone.md' })).toEqual({ ok: false, problem: 'gone' });
    expect(await view.openKept({ root: 'work', path: 'b.csv' })).toMatchObject({ ok: true, file: { format: 'sheet' } });
    expect(asked).toEqual([{ at: path.resolve('/work/chat/b.csv'), threadId: chat }]);
  });

  it('forgets nothing it was never given, and does not remember files it cannot show', async () => {
    const view = service(memoryFs({}));
    view.remember(ID, { name: 'tool.exe', bytes: new Uint8Array([1]) });
    expect(await view.openAttachment(ID)).toEqual({ ok: false, problem: 'gone' });
  });
});

const APPS = () => [{ id: 'n', name: 'Notion', local: false }, { id: 'l', name: 'files', local: true }];

describe('a chat turning apps off', () => {
  it('has files and commands as one more entry when its model takes them from Majarra', () => {
    const choices = new ChatToolChoices();
    const tools = createChatTools({ sources: APPS, choices, workspaceIn: (threadId) => threadId === ID });
    expect(tools.get(ID).tools[0]).toEqual({ id: 'workspace', name: 'Files and commands', local: true, on: true });
    expect(tools.get(BOOK).tools.map((t) => t.id)).toEqual(['n', 'l']);
    expect(tools.get(null).tools.map((t) => t.id)).toEqual(['n', 'l']);
    expect(tools.set(ID, ['workspace']).tools.map((t) => t.on)).toEqual([false, true, true]);
    expect(choices.off(ID)).toEqual(new Set(['workspace']));
  });

  it('lists every app on, and keeps only known ids off for the chat', () => {
    const tools = createChatTools({ sources: APPS, choices: new ChatToolChoices(), workspaceIn: () => false });
    expect(tools.get(null).tools.every((t) => t.on)).toBe(true);
    expect(tools.set(ID, ['n', 'ghost']).tools).toEqual([
      { id: 'n', name: 'Notion', local: false, on: false },
      { id: 'l', name: 'files', local: true, on: true },
    ]);
    expect(tools.get(ID).tools[0]?.on).toBe(false);
  });
});
