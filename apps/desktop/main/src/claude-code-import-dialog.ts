import type { ClaudeCodeReading } from '@majarra/core';
import type { Locale } from '@majarra/shared';

/**
 * P8-B7: main's own folder dialog for an import from Claude Code. The renderer never names a path:
 * main asks, and core reads only Claude Code's documented places (CLAUDE.md files and skills) in
 * the one folder the person picked. Hidden folders are shown so a person can pick their own
 * `.claude` folder; nothing in it beyond CLAUDE.md and skills is read.
 */

export interface FolderDialogOptions {
  title: string;
  buttonLabel: string;
  defaultPath: string;
  properties: ['openDirectory', 'showHiddenFiles'];
}

export interface FolderDialogAnswer {
  canceled: boolean;
  filePaths: string[];
}

export interface ClaudeCodeFolderPickerDeps {
  showOpenDialog: (options: FolderDialogOptions) => Promise<FolderDialogAnswer>;
  read: (folder: string) => Promise<ClaudeCodeReading>;
  locale: () => Locale;
  defaultDir: () => string;
}

const WORDS: Readonly<Record<Locale, { title: string; button: string }>> = Object.freeze({
  ar: { title: 'استيراد من Claude Code', button: 'اختر المجلد' },
  en: { title: 'Import from Claude Code', button: 'Choose folder' },
});

const baseName = (folder: string): string => folder.replace(/[\\/]+$/, '').split(/[\\/]/).pop() ?? '';

export function createClaudeCodeFolderPicker(
  deps: ClaudeCodeFolderPickerDeps,
): () => Promise<{ readonly folder: string; readonly reading: ClaudeCodeReading } | null> {
  return async () => {
    const words = WORDS[deps.locale()] ?? WORDS.en;
    const answer = await deps.showOpenDialog({
      title: words.title,
      buttonLabel: words.button,
      defaultPath: deps.defaultDir(),
      properties: ['openDirectory', 'showHiddenFiles'],
    });
    const folder = answer.canceled ? undefined : answer.filePaths[0];
    if (!folder) return null;
    return { folder: baseName(folder), reading: await deps.read(folder) };
  };
}
