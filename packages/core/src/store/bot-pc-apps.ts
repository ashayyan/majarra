import type { DatabaseSync } from 'node:sqlite';
import { PC_APPS_MAX, pcAppExe } from '@majarra/shared';
import { BotStoreError, inSavepoint } from './bots.js';

/**
 * P11-B10: which PC apps each bot may use (table bot_pc_app, v24). Off by default: a bot with
 * none has no control of the PC. Only the person changes the list, from the bot's settings.
 */
export class BotPcApps {
  constructor(
    private readonly db: DatabaseSync,
    private readonly now: () => Date = () => new Date(),
  ) {}

  /** The bot's allowed program files, sorted; empty for an unknown or archived bot. */
  list(botId: string): string[] {
    const rows = this.db
      .prepare(
        `SELECT a.exe AS exe FROM bot_pc_app a JOIN bot b ON b.id = a.bot_id
         WHERE a.bot_id = ? AND b.archived_at IS NULL ORDER BY a.exe`,
      )
      .all(botId) as { exe: string }[];
    return rows.map((r) => r.exe);
  }

  /**
   * Replaces the bot's list. Each name is kept as its program file (`spotify.exe`); duplicates
   * fold. Throws BOT_NOT_FOUND for an unknown or archived bot and BOT_INVALID for a name that is
   * not a program file or a list over PC_APPS_MAX.
   */
  set(botId: string, exes: readonly string[]): string[] {
    const kept = new Set<string>();
    for (const e of exes) {
      const exe = pcAppExe(e);
      if (exe === null) throw new BotStoreError('BOT_INVALID');
      kept.add(exe);
    }
    if (kept.size > PC_APPS_MAX) throw new BotStoreError('BOT_INVALID');
    return inSavepoint(this.db, () => {
      if (this.db.prepare('SELECT 1 FROM bot WHERE id = ? AND archived_at IS NULL').get(botId) === undefined) {
        throw new BotStoreError('BOT_NOT_FOUND');
      }
      const at = this.now().toISOString();
      this.db.prepare('DELETE FROM bot_pc_app WHERE bot_id = ?').run(botId);
      const insert = this.db.prepare('INSERT INTO bot_pc_app (bot_id, exe, added_at) VALUES (?, ?, ?)');
      for (const exe of [...kept].sort()) insert.run(botId, exe, at);
      return this.list(botId);
    });
  }

  /** The bot behind a thread, for the PC tools: undefined for a plain or room thread or an archived bot. */
  botOfThread(threadId: string): string | undefined {
    const row = this.db
      .prepare('SELECT b.id AS id FROM thread t JOIN bot b ON b.id = t.bot_id WHERE t.id = ? AND b.archived_at IS NULL')
      .get(threadId) as { id: string } | undefined;
    return row?.id;
  }
}
