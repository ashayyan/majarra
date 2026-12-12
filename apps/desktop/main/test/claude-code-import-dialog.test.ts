import { describe, expect, it, vi } from 'vitest';
import type { ClaudeCodeReading } from '@majarra/core';
import { createClaudeCodeFolderPicker, type ClaudeCodeFolderPickerDeps } from '../src/claude-code-import-dialog.js';

/** P8-B7: main's own folder dialog; the renderer never names a path, and only the picked folder is read. */
const empty: ClaudeCodeReading = { files: [], facts: { items: [], instructions: 0, tooLong: 0, more: 0 }, links: 0, skills: [], skipped: 0, moreSkills: 0 };
const deps = (over: Partial<ClaudeCodeFolderPickerDeps> = {}): ClaudeCodeFolderPickerDeps => ({
  showOpenDialog: vi.fn(async () => ({ canceled: false, filePaths: ['/home/a/code/my-app'] })),
  read: vi.fn(async () => empty),
  locale: () => 'en',
  defaultDir: () => '/home/a',
  ...over,
});

describe('createClaudeCodeFolderPicker (P8-B7)', () => {
  it('reads the one folder picked and gives only its name', async () => {
    const d = deps();
    await expect(createClaudeCodeFolderPicker(d)()).resolves.toEqual({ folder: 'my-app', reading: empty });
    expect(d.read).toHaveBeenCalledWith('/home/a/code/my-app');
    expect(d.showOpenDialog).toHaveBeenCalledWith(
      expect.objectContaining({ defaultPath: '/home/a', properties: ['openDirectory', 'showHiddenFiles'], title: 'Import from Claude Code' }),
    );
  });

  it('answers null and reads nothing when the dialog is closed', async () => {
    const d = deps({ showOpenDialog: vi.fn(async () => ({ canceled: true, filePaths: [] })) });
    await expect(createClaudeCodeFolderPicker(d)()).resolves.toBeNull();
    expect(d.read).not.toHaveBeenCalled();
  });

  it('names a Windows folder by its own name', async () => {
    const d = deps({ showOpenDialog: vi.fn(async () => ({ canceled: false, filePaths: ['C:\\Users\\a\\.claude'] })) });
    await expect(createClaudeCodeFolderPicker(d)()).resolves.toMatchObject({ folder: '.claude' });
  });

  it('uses Arabic words in Arabic', async () => {
    const d = deps({ locale: () => 'ar' });
    await createClaudeCodeFolderPicker(d)();
    expect(d.showOpenDialog).toHaveBeenCalledWith(expect.objectContaining({ title: 'استيراد من Claude Code' }));
  });
});
