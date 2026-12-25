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

const WORDS = Object.freeze({ title: 'Choose the Claude Code folder with CLAUDE.md or a skills folder', button: 'Choose' });

export function createClaudeFolderPicker(deps: {
  showOpenDialog: (options: ClaudeFolderDialogOptions) => Promise<{ canceled: boolean; filePaths: string[] }>;
  home?: () => string;
}): () => Promise<string | null> {
  return async () => {
    const defaultPath = (deps.home ?? homedir)();
    const answer = await deps.showOpenDialog({ title: WORDS.title, buttonLabel: WORDS.button, defaultPath, properties: ['openDirectory'] });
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

const SOURCE_WORDS = Object.freeze({
  file: 'Choose a SKILL.md file',
  folder: 'Choose a skill folder, or a folder of skills',
  button: 'Choose',
  kind: 'Skill file',
});

export function createSkillSourcePicker(deps: {
  showOpenDialog: (options: SkillSourceDialogOptions) => Promise<{ canceled: boolean; filePaths: string[] }>;
  home?: () => string;
}): (from: 'file' | 'folder') => Promise<string | null> {
  return async (from) => {
    const defaultPath = (deps.home ?? homedir)();
    const answer = await deps.showOpenDialog(
      from === 'file'
        ? { title: SOURCE_WORDS.file, buttonLabel: SOURCE_WORDS.button, defaultPath, properties: ['openFile'], filters: [{ name: SOURCE_WORDS.kind, extensions: ['md'] }] }
        : { title: SOURCE_WORDS.folder, buttonLabel: SOURCE_WORDS.button, defaultPath, properties: ['openDirectory'] },
    );
    return answer.canceled ? null : (answer.filePaths[0] ?? null);
  };
}
