import { describe, expect, it, vi } from 'vitest';
import { ATTACH_FILE_BYTES_MAX, ATTACH_FILES_MAX } from '@majarra/shared';
import { AttachmentStore, type Orchestrator, type ThreadStore } from '@majarra/core';
import { createAttachmentPicker, type AttachmentPickerDeps } from '../src/attachment-dialog.js';
import { createDefaultHandlers } from '../src/handlers.js';
import { NotFoundError } from '../src/ipc-router.js';

const utf8 = (s: string) => new TextEncoder().encode(s);

function picker(paths: string[] | null, files: Record<string, string | number>, store = new AttachmentStore()) {
  const deps: AttachmentPickerDeps = {
    showOpenDialog: vi.fn(async () => (paths ? { canceled: false, filePaths: paths } : { canceled: true, filePaths: [] })),
    fileSize: vi.fn(async (p: string) => {
      const f = files[p];
      if (f === undefined) throw new Error('gone');
      return typeof f === 'number' ? f : utf8(f).byteLength;
    }),
    readFile: vi.fn(async (p: string) => utf8(String(files[p]))),
    store,
    locale: () => 'en',
    defaultDir: () => 'C:\\Users\\a\\Documents',
  };
  return { pick: createAttachmentPicker(deps), deps, store };
}

describe('attachment dialog (P12-O3)', () => {
  it('answers nothing when the person closes the dialog', async () => {
    const { pick, deps } = picker(null, {});
    expect(await pick()).toEqual({ files: [], refused: [] });
    expect(deps.showOpenDialog).toHaveBeenCalledWith(expect.objectContaining({ properties: ['openFile', 'multiSelections'] }));
  });

  it('keeps text files by id and name, never the path, and names the refused ones', async () => {
    const { pick, deps } = picker(['C:\\a\\plan.md', 'C:\\a\\film.mp4', 'C:\\a\\huge.txt', 'C:\\a\\gone.txt'], {
      'C:\\a\\plan.md': '# Plan',
      'C:\\a\\film.mp4': 'x',
      'C:\\a\\huge.txt': ATTACH_FILE_BYTES_MAX + 1,
    });
    const answer = await pick();
    expect(answer.files).toEqual([{ id: expect.any(String), name: 'plan.md' }]);
    expect(answer.refused).toEqual([
      { name: 'film.mp4', reason: 'not_text' },
      { name: 'huge.txt', reason: 'too_large' },
      { name: 'gone.txt', reason: 'unreadable' },
    ]);
    expect(JSON.stringify(answer)).not.toContain('C:');
    // The large file is never read.
    expect(deps.readFile).not.toHaveBeenCalledWith('C:\\a\\huge.txt');
  });

  it('reads at most the limit of files', async () => {
    const paths = Array.from({ length: ATTACH_FILES_MAX + 2 }, (_, i) => `f${i}.txt`);
    const { pick } = picker(paths, Object.fromEntries(paths.map((p) => [p, 'x'])));
    expect((await pick()).files).toHaveLength(ATTACH_FILES_MAX);
  });
});

describe('thread.send with attachments (P12-O3)', () => {
  const threadId = '0f8fad5b-d9cb-469f-a165-70867728950e';

  it('sends the files as outside text, once', async () => {
    const store = new AttachmentStore();
    const added = store.add('notes.txt', utf8('Buy milk'));
    if (!('file' in added)) throw new Error('refused');
    const send = vi.fn(() => ({ message: { id: 'm1' } }));
    const handlers = createDefaultHandlers({
      appVersion: '0.0.0',
      threads: {} as ThreadStore,
      orchestrator: { send } as unknown as Orchestrator,
      attachments: { pick: async () => ({ files: [], refused: [] }), read: (ids) => store.read(ids), forget: (ids) => store.forget(ids) },
    });
    await handlers['thread.send']({ threadId, text: 'Sum this up', attachments: [added.file.id] });
    expect(send).toHaveBeenCalledWith({
      threadId,
      text: 'Sum this up',
      context: { source: 'a file the person attached', text: 'File: notes.txt\nBuy milk' },
    });
    await expect(handlers['thread.send']({ threadId, text: 'again', attachments: [added.file.id] })).rejects.toBeInstanceOf(NotFoundError);
    expect(send).toHaveBeenCalledTimes(1);
  });

  it('refuses attachments where nothing keeps them', async () => {
    const handlers = createDefaultHandlers({ appVersion: '0.0.0' });
    await expect(handlers['attach.pick']({})).rejects.toThrow();
    await expect(handlers['thread.send']({ threadId, text: 'x', attachments: [crypto.randomUUID()] })).rejects.toThrow();
  });
});
