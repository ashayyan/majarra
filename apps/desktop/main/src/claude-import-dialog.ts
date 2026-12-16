import type { Locale } from '@majarra/shared';
import { homedir } from 'node:os';

/**
 * P8-B7: main's own dialog for the Claude Code folder to import. The person picks the folder;
 * main never opens it on a place of its own choosing (PLAN AC5, token audit).
 */
export interface ClaudeFolderDialogOptions {
  title: string;
  buttonLabel: string;
  defaultPath: string;
  properties: ['openDirectory'];
}

const WORDS: Readonly<Record<Locale, { title: string; button: string }>> = Object.freeze({
  ar: { title: 'اختر مجلد Claude Code الذي فيه CLAUDE.md أو مجلد skills', button: 'اختر' },
  en: { title: 'Choose the Claude Code folder with CLAUDE.md or a skills folder', button: 'Choose' },
});

export function createClaudeFolderPicker(deps: {
  showOpenDialog: (options: ClaudeFolderDialogOptions) => Promise<{ canceled: boolean; filePaths: string[] }>;
  locale: () => Locale;
  home?: () => string;
}): () => Promise<string | null> {
  return async () => {
    const words = WORDS[deps.locale()] ?? WORDS.en;
    const defaultPath = (deps.home ?? homedir)();
    const answer = await deps.showOpenDialog({ title: words.title, buttonLabel: words.button, defaultPath, properties: ['openDirectory'] });
    return answer.canceled ? null : (answer.filePaths[0] ?? null);
  };
}

/** Skills pop-up, Install tab: main's own dialog for one SKILL.md file or a skill folder. */
export interface SkillSourceDialogOptions {
  title: string;
  buttonLabel: string;
  defaultPath: string;
  properties: ['openFile'] | ['openDirectory'];
  filters?: { name: string; extensions: string[] }[];
}

const SOURCE_WORDS: Readonly<Record<Locale, { file: string; folder: string; button: string; kind: string }>> = Object.freeze({
  ar: { file: 'اختر ملف SKILL.md', folder: 'اختر مجلد مهارة أو مجلدًا فيه مهارات', button: 'اختر', kind: 'ملف مهارة' },
  en: { file: 'Choose a SKILL.md file', folder: 'Choose a skill folder, or a folder of skills', button: 'Choose', kind: 'Skill file' },
});

export function createSkillSourcePicker(deps: {
  showOpenDialog: (options: SkillSourceDialogOptions) => Promise<{ canceled: boolean; filePaths: string[] }>;
  locale: () => Locale;
  home?: () => string;
}): (from: 'file' | 'folder') => Promise<string | null> {
  return async (from) => {
    const words = SOURCE_WORDS[deps.locale()] ?? SOURCE_WORDS.en;
    const defaultPath = (deps.home ?? homedir)();
    const answer = await deps.showOpenDialog(
      from === 'file'
        ? { title: words.file, buttonLabel: words.button, defaultPath, properties: ['openFile'], filters: [{ name: words.kind, extensions: ['md'] }] }
        : { title: words.folder, buttonLabel: words.button, defaultPath, properties: ['openDirectory'] },
    );
    return answer.canceled ? null : (answer.filePaths[0] ?? null);
  };
}
