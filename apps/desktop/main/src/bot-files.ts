import {
  ATTACH_FILE_BYTES_MAX,
  BOT_FILES_MAX,
  type BotFileRefusalReason,
  type BotFilesAddResponse,
  type BotFilesListResponse,
  type BotFilesRepickResponse,
  type BotFileView,
  type Locale,
} from '@majarra/shared';
import { lstat, readFile } from 'node:fs/promises';
import type { Logger } from './log.js';
import { attachmentName, botFileThere, BotStoreError, readAttachmentText, readBotFiles, type BotFileFs, type BotFiles, type UntrustedContext } from '@majarra/core';

/**
 * P12-M1b: files the person names for a bot to remember. Main's own open dialog picks them and
 * main keeps only where they are; the renderer sees names and whether each is still there. A file
 * is checked once when picked (it must read as text) and read again, in full, each time a new
 * chat with the bot starts. Its text goes with that first message as outside text and is never
 * kept. A file moved or deleted since is missing: it is not looked for elsewhere.
 */

export interface BotFileDialogOptions {
  title: string;
  buttonLabel: string;
  defaultPath: string;
  properties: ['openFile'] | ['openFile', 'multiSelections'];
}

export interface BotFileServiceDeps {
  store: Pick<BotFiles, 'list' | 'add' | 'repoint' | 'remove' | 'botOfNewChat'>;
  showOpenDialog: (options: BotFileDialogOptions) => Promise<{ canceled: boolean; filePaths: string[] }>;
  locale: () => Locale;
  defaultDir: () => string;
  fs?: BotFileFs;
  /** Counts only: never a name, a path or any text. */
  log?: Logger;
}

export interface BotFileService {
  list(botId: string): Promise<BotFilesListResponse>;
  add(botId: string): Promise<BotFilesAddResponse>;
  repick(botId: string, id: string): Promise<BotFilesRepickResponse>;
  remove(botId: string, id: string): Promise<BotFilesListResponse>;
  /** The bot's files as outside text for the first message of a new chat with it; null otherwise. */
  forNewChat(threadId: string): Promise<UntrustedContext | null>;
}

const WORDS: Readonly<Record<Locale, { add: string; repick: string; button: string }>> = Object.freeze({
  ar: { add: 'ملفات يتذكرها البوت', repick: 'اختر الملف من جديد', button: 'اختر' },
  en: { add: 'Files this bot remembers', repick: 'Pick the file again', button: 'Choose' },
});

export function createBotFileService(deps: BotFileServiceDeps): BotFileService {
  const fs: BotFileFs = deps.fs ?? { lstat, readFile };
  const words = () => WORDS[deps.locale()] ?? WORDS.en;

  const view = async (botId: string): Promise<BotFileView[]> =>
    Promise.all(deps.store.list(botId).map(async (f) => ({ id: f.id, name: f.name, missing: !(await botFileThere(f.path, fs)) })));

  /** Whether a picked file can be read as text now; its text is dropped at once. */
  const check = async (filePath: string): Promise<BotFileRefusalReason | null> => {
    try {
      const s = await fs.lstat(filePath);
      if (!s.isFile() || s.isSymbolicLink()) return 'unreadable';
      if (s.size > ATTACH_FILE_BYTES_MAX) return 'too_large';
      const text = readAttachmentText(attachmentName(filePath), await fs.readFile(filePath));
      return text.ok ? null : text.reason;
    } catch {
      return 'unreadable';
    }
  };

  return {
    list: async (botId) => ({ botId, files: await view(botId) }),

    add: async (botId) => {
      const answer = await deps.showOpenDialog({
        title: words().add,
        buttonLabel: words().button,
        defaultPath: deps.defaultDir(),
        properties: ['openFile', 'multiSelections'],
      });
      const refused: BotFilesAddResponse['refused'] = [];
      if (!answer.canceled) {
        for (const filePath of answer.filePaths.slice(0, BOT_FILES_MAX * 2)) {
          const name = attachmentName(filePath);
          const reason = await check(filePath);
          if (reason !== null) {
            refused.push({ name, reason });
            continue;
          }
          const added = deps.store.add(botId, filePath);
          if ('refused' in added) refused.push({ name, reason: added.refused });
        }
      }
      deps.log?.({ event: 'bot-files-add', picked: answer.canceled ? 0 : answer.filePaths.length, refused: refused.length });
      return { botId, files: await view(botId), refused };
    },

    repick: async (botId, id) => {
      // An unknown file (or bot) opens no dialog.
      if (!deps.store.list(botId).some((f) => f.id === id)) throw new BotStoreError('BOT_NOT_FOUND');
      const answer = await deps.showOpenDialog({ title: words().repick, buttonLabel: words().button, defaultPath: deps.defaultDir(), properties: ['openFile'] });
      let refused: BotFileRefusalReason | null = null;
      const [filePath] = answer.canceled ? [] : answer.filePaths;
      if (filePath !== undefined) {
        refused = await check(filePath);
        if (refused === null) {
          const moved = deps.store.repoint(botId, id, filePath);
          if ('refused' in moved) refused = moved.refused;
        }
      }
      deps.log?.({ event: 'bot-files-repick', picked: filePath !== undefined, refused: refused !== null });
      return { botId, files: await view(botId), refused };
    },

    remove: async (botId, id) => {
      deps.store.remove(botId, id);
      return { botId, files: await view(botId) };
    },

    forNewChat: async (threadId) => {
      const botId = deps.store.botOfNewChat(threadId);
      if (botId === undefined) return null;
      const files = deps.store.list(botId);
      if (files.length === 0) return null;
      const read = await readBotFiles(files, fs);
      deps.log?.({ event: 'bot-files-read', files: files.length, missing: read.missing.length, unreadable: read.unreadable.length });
      return read.context;
    },
  };
}
