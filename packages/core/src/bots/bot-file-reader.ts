import { lstat, readFile } from 'node:fs/promises';
import { ATTACH_FILE_BYTES_MAX, ATTACH_TEXT_MAX } from '@majarra/shared';
import { readAttachmentText } from '../attachments/attachment-store.js';
import type { UntrustedContext } from '../orchestrator/orchestrator.js';
import type { BotFileRef } from '../store/bot-files.js';

/**
 * P12-M1b: a bot's remembered files, read again when they are used. Nothing read here is kept:
 * the text goes once, as outside text, with the message that starts a new chat with the bot.
 * A file no longer where it was picked (moved, deleted, swapped for a link) is missing and is
 * not followed anywhere else; the person picks it again.
 */

export interface BotFileFs {
  lstat(path: string): Promise<{ isFile(): boolean; isSymbolicLink(): boolean; size: number }>;
  readFile(path: string): Promise<Uint8Array>;
}

const nodeFs: BotFileFs = { lstat, readFile };

export interface BotFilesRead {
  /** Every readable file as one piece of outside text; null when none could be read. */
  readonly context: UntrustedContext | null;
  /** Ids of files no longer where they were picked. */
  readonly missing: readonly string[];
  /** Ids of files still there that could not be read as text (too large, not text, locked). */
  readonly unreadable: readonly string[];
}

/** Whether a remembered file is still a plain file where it was picked. */
export async function botFileThere(path: string, fs: BotFileFs = nodeFs): Promise<boolean> {
  try {
    const s = await fs.lstat(path);
    return s.isFile() && !s.isSymbolicLink();
  } catch {
    return false;
  }
}

export async function readBotFiles(files: readonly BotFileRef[], fs: BotFileFs = nodeFs): Promise<BotFilesRead> {
  const missing: string[] = [];
  const unreadable: string[] = [];
  const read: { name: string; text: string }[] = [];
  for (const f of files) {
    let size: number;
    try {
      const s = await fs.lstat(f.path);
      if (!s.isFile() || s.isSymbolicLink()) {
        missing.push(f.id);
        continue;
      }
      size = s.size;
    } catch {
      missing.push(f.id);
      continue;
    }
    if (size > ATTACH_FILE_BYTES_MAX) {
      unreadable.push(f.id);
      continue;
    }
    try {
      const text = readAttachmentText(f.name, await fs.readFile(f.path));
      if (text.ok) read.push({ name: f.name, text: text.text });
      else unreadable.push(f.id);
    } catch {
      unreadable.push(f.id);
    }
  }
  if (read.length === 0) return { context: null, missing, unreadable };
  const share = Math.floor(ATTACH_TEXT_MAX / read.length);
  const text = read.map((f) => `File: ${f.name}\n${f.text.length > share ? `${f.text.slice(0, share)}…` : f.text}`).join('\n\n');
  return {
    context: { source: read.length === 1 ? 'a file the person keeps for this bot' : `${String(read.length)} files the person keeps for this bot`, text },
    missing,
    unreadable,
  };
}
