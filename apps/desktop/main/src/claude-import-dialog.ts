import type { Locale } from '@majarra/shared';
import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';

/** P8-B7: main's own dialog for the Claude Code folder to import. It opens on `~/.claude` when there is one. */
export interface ClaudeFolderDialogOptions {
  title: string;
  buttonLabel: string;
  defaultPath: string;
  properties: ['openDirectory'];
}

const WORDS: Readonly<Record<Locale, { title: string; button: string }>> = Object.freeze({
  ar: { title: 'اختر مجلد Claude Code (مثل ‎.claude أو مشروع فيه CLAUDE.md)', button: 'اختر' },
  en: { title: 'Choose a Claude Code folder (like .claude, or a project with CLAUDE.md)', button: 'Choose' },
});

export function createClaudeFolderPicker(deps: {
  showOpenDialog: (options: ClaudeFolderDialogOptions) => Promise<{ canceled: boolean; filePaths: string[] }>;
  locale: () => Locale;
  home?: () => string;
  exists?: (p: string) => boolean;
}): () => Promise<string | null> {
  return async () => {
    const words = WORDS[deps.locale()] ?? WORDS.en;
    const home = (deps.home ?? homedir)();
    const claude = path.join(home, '.claude');
    const defaultPath = (deps.exists ?? existsSync)(claude) ? claude : home;
    const answer = await deps.showOpenDialog({ title: words.title, buttonLabel: words.button, defaultPath, properties: ['openDirectory'] });
    return answer.canceled ? null : (answer.filePaths[0] ?? null);
  };
}
