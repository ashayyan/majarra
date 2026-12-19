import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { ChatToolChoices } from '@majarra/core';
import { createChatTools, FileViewService, FrameStore, isFrameUrl, isInside, VIZ_FRAME_POLICY, fileViewFormatOf, type FileFs } from '../src/composer.js';
import { createDropAttacher } from '../src/attachment-dialog.js';
import { AttachmentStore } from '@majarra/core';

const ID = '3f2504e0-4f89-41d3-9a0c-0305e82c3301';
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

function service(fs: FileFs, extra: Partial<ConstructorParameters<typeof FileViewService>[0]> = {}) {
  let n = 0;
  return new FileViewService({
    frames: new FrameStore(),
    folderFor: () => ROOT,
    showOpenDialog: async () => ({ canceled: true, filePaths: [] }),
    showSaveDialog: async () => ({ canceled: true }),
    defaultDir: () => '/docs',
    locale: () => 'en',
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
});

describe('the file viewer', () => {
  it('knows the formats it opens', () => {
    expect(fileViewFormatOf('a.CSV')).toBe('csv');
    expect(fileViewFormatOf('notes.md')).toBe('markdown');
    expect(fileViewFormatOf('x.pdf')).toBe('pdf');
    expect(fileViewFormatOf('run.exe')).toBeNull();
  });

  it('opens a path a reply named only inside the chat folder', async () => {
    const fs = memoryFs({ '/work/chat/out/data.csv': 'a,b\n1,2', '/etc/passwd': 'root' });
    const view = service(fs);
    const ok = await view.openNamed(ID, 'out/data.csv');
    expect(ok).toMatchObject({ ok: true, file: { name: 'data.csv', format: 'csv', text: 'a,b\n1,2', canSave: true, savesAs: false } });
    expect(await view.openNamed(ID, '../../etc/passwd')).toEqual({ ok: false, problem: 'outside' });
    expect(await view.openNamed(ID, '/etc/passwd')).toEqual({ ok: false, problem: 'outside' });
    expect(isInside('/a/b', '/a/bc')).toBe(false);
  });

  it('saves back, and refuses when the file changed on disk since it opened', async () => {
    const fs = memoryFs({ '/work/chat/t.csv': 'a\n1' });
    const view = service(fs);
    const opened = await view.openNamed(ID, 't.csv');
    if (!opened.ok) throw new Error('not opened');
    expect(await view.save(opened.file.token, 'a\n2')).toMatchObject({ ok: true });
    expect(fs.files.get(path.resolve('/work/chat/t.csv'))?.text).toBe('a\n2');
    fs.files.set(path.resolve('/work/chat/t.csv'), { text: 'someone else', mtimeMs: 99 });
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
        return { canceled: false, filePath: '/docs/out.csv' };
      },
    });
    const drop = createDropAttacher({ store, remember: (id, source) => view.remember(id, source) });
    const picked = await drop([{ path: 'نتائج.csv', size: 7, bytes: new TextEncoder().encode('أ,ب\n1,2') }]);
    const id = picked.files[0]?.id ?? '';
    expect(picked.files[0]?.size).toBe(new TextEncoder().encode('أ,ب\n1,2').byteLength);
    const opened = await view.openAttachment(id);
    if (!opened.ok) throw new Error('not opened');
    expect(opened.file).toMatchObject({ text: 'أ,ب\n1,2', savesAs: true });
    expect(await view.save(opened.file.token, 'x,y')).toMatchObject({ ok: true });
    expect(asked).toBe(path.join('/docs', 'نتائج.csv'));
    expect(fs.files.get(path.resolve('/docs/out.csv'))?.text).toBe('x,y');
  });

  it('forgets nothing it was never given, and does not remember files it cannot show', async () => {
    const view = service(memoryFs({}));
    view.remember(ID, { name: 'tool.exe', bytes: new Uint8Array([1]) });
    expect(await view.openAttachment(ID)).toEqual({ ok: false, problem: 'gone' });
  });
});

describe('a chat turning apps off', () => {
  it('lists every app on, and keeps only known ids off for the chat', () => {
    const tools = createChatTools(() => [{ id: 'n', name: 'Notion', local: false }, { id: 'l', name: 'files', local: true }], new ChatToolChoices());
    expect(tools.get(null).tools.every((t) => t.on)).toBe(true);
    expect(tools.set(ID, ['n', 'ghost']).tools).toEqual([
      { id: 'n', name: 'Notion', local: false, on: false },
      { id: 'l', name: 'files', local: true, on: true },
    ]);
    expect(tools.get(ID).tools[0]?.on).toBe(false);
  });
});
