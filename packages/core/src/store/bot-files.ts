import { randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { BOT_FILES_MAX } from '@majarra/shared';
import { attachmentName } from '../attachments/attachment-store.js';
import { BotStoreError, inSavepoint } from './bots.js';

/** One remembered file, as main sees it. The path never leaves main. */
export interface BotFileRef {
  readonly id: string;
  readonly name: string;
  readonly path: string;
}

export type BotFileAdd = { readonly file: BotFileRef } | { readonly refused: 'full' | 'duplicate' };

/**
 * P12-M1b: files each bot remembers (table bot_file, v34): references only. Only the person adds
 * or removes them, from the bot's settings, through main's own open dialog.
 */
export class BotFiles {
  constructor(
    private readonly db: DatabaseSync,
    private readonly now: () => Date = () => new Date(),
    private readonly newId: () => string = randomUUID,
  ) {}

  /** The bot's files, in the order they were added; empty for an unknown or archived bot. */
  list(botId: string): BotFileRef[] {
    return this.db
      .prepare(
        `SELECT f.id AS id, f.name AS name, f.path AS path FROM bot_file f JOIN bot b ON b.id = f.bot_id
         WHERE f.bot_id = ? AND b.archived_at IS NULL ORDER BY f.added_at, f.rowid`,
      )
      .all(botId) as unknown as BotFileRef[];
  }

  /**
   * Remember one file the person picked. Throws BOT_NOT_FOUND for an unknown or archived bot;
   * answers `full` past BOT_FILES_MAX and `duplicate` for a file the bot already remembers.
   */
  add(botId: string, path: string): BotFileAdd {
    return inSavepoint(this.db, () => {
      this.#mustExist(botId);
      if (this.db.prepare('SELECT 1 FROM bot_file WHERE bot_id = ? AND path = ?').get(botId, path) !== undefined) {
        return { refused: 'duplicate' as const };
      }
      const count = (this.db.prepare('SELECT count(*) AS n FROM bot_file WHERE bot_id = ?').get(botId) as { n: number }).n;
      if (count >= BOT_FILES_MAX) return { refused: 'full' as const };
      const file: BotFileRef = { id: this.newId(), name: attachmentName(path), path };
      this.db
        .prepare('INSERT INTO bot_file (id, bot_id, name, path, added_at) VALUES (?, ?, ?, ?, ?)')
        .run(file.id, botId, file.name, file.path, this.now().toISOString());
      return { file };
    });
  }

  /**
   * Point a missing file at where the person picked it again. Throws BOT_NOT_FOUND for an unknown
   * file; answers `duplicate` when the bot already remembers the new place under another entry.
   */
  repoint(botId: string, id: string, path: string): BotFileAdd {
    return inSavepoint(this.db, () => {
      this.#mustExist(botId);
      if (this.db.prepare('SELECT 1 FROM bot_file WHERE id = ? AND bot_id = ?').get(id, botId) === undefined) {
        throw new BotStoreError('BOT_NOT_FOUND');
      }
      const other = this.db.prepare('SELECT id FROM bot_file WHERE bot_id = ? AND path = ?').get(botId, path) as { id: string } | undefined;
      if (other !== undefined && other.id !== id) return { refused: 'duplicate' as const };
      const name = attachmentName(path);
      this.db.prepare('UPDATE bot_file SET name = ?, path = ? WHERE id = ?').run(name, path, id);
      return { file: { id, name, path } };
    });
  }

  /**
   * The bot whose remembered files go with this message: the thread's own bot, only while the
   * thread has no message yet (a new chat). Undefined for a plain or room thread, an archived bot,
   * or a chat already under way.
   */
  botOfNewChat(threadId: string): string | undefined {
    const row = this.db
      .prepare(
        `SELECT b.id AS id FROM thread t JOIN bot b ON b.id = t.bot_id
         WHERE t.id = ? AND b.archived_at IS NULL AND NOT EXISTS (SELECT 1 FROM message m WHERE m.thread_id = t.id)`,
      )
      .get(threadId) as { id: string } | undefined;
    return row?.id;
  }

  /** Forget one file; the file itself is not touched. False when the bot has no such file. */
  remove(botId: string, id: string): boolean {
    return this.db.prepare('DELETE FROM bot_file WHERE id = ? AND bot_id = ?').run(id, botId).changes > 0;
  }

  #mustExist(botId: string): void {
    if (this.db.prepare('SELECT 1 FROM bot WHERE id = ? AND archived_at IS NULL').get(botId) === undefined) {
      throw new BotStoreError('BOT_NOT_FOUND');
    }
  }
}
