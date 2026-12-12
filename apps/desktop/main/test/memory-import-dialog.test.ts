import { describe, expect, it, vi } from 'vitest';
import { createMemoryExportPicker, MEMORY_EXPORT_MAX_BYTES, type MemoryExportPickerDeps } from '../src/memory-import-dialog.js';

/** P12-M2: main's own open dialog; the renderer never names a path. */
const deps = (over: Partial<MemoryExportPickerDeps> = {}): MemoryExportPickerDeps => ({
  showOpenDialog: vi.fn(async () => ({ canceled: false, filePaths: ['/home/a/Downloads/chatgpt-memories.txt'] })),
  fileSize: vi.fn(async () => 10),
  readFile: vi.fn(async () => 'Likes tea'),
  locale: () => 'en',
  defaultDir: () => '/home/a/Downloads',
  ...over,
});

describe('createMemoryExportPicker (P12-M2)', () => {
  it('reads the picked file and gives only its name', async () => {
    const d = deps();
    await expect(createMemoryExportPicker(d)()).resolves.toEqual({ name: 'chatgpt-memories.txt', text: 'Likes tea' });
    expect(d.showOpenDialog).toHaveBeenCalledWith(
      expect.objectContaining({ defaultPath: '/home/a/Downloads', properties: ['openFile'], title: 'Import memory from another assistant' }),
    );
  });

  it('answers null when the dialog is closed', async () => {
    const d = deps({ showOpenDialog: vi.fn(async () => ({ canceled: true, filePaths: [] })) });
    await expect(createMemoryExportPicker(d)()).resolves.toBeNull();
    expect(d.readFile).not.toHaveBeenCalled();
  });

  it('does not read a file over the limit', async () => {
    const d = deps({
      showOpenDialog: vi.fn(async () => ({ canceled: false, filePaths: ['C:\\Users\\a\\conversations.json'] })),
      fileSize: vi.fn(async () => MEMORY_EXPORT_MAX_BYTES + 1),
    });
    await expect(createMemoryExportPicker(d)()).resolves.toEqual({ name: 'conversations.json', text: '', tooLarge: true });
    expect(d.readFile).not.toHaveBeenCalled();
  });

  it('uses Arabic words in Arabic', async () => {
    const d = deps({ locale: () => 'ar' });
    await createMemoryExportPicker(d)();
    expect(d.showOpenDialog).toHaveBeenCalledWith(expect.objectContaining({ title: 'استيراد ذاكرة من مساعد آخر' }));
  });
});
