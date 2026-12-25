import type { DatabaseSync } from 'node:sqlite';
import type { EngineContextReading } from '../engines/types.js';

/** How full a chat's context is, as its newest run's engine said. */
export interface ThreadContext {
  readonly engine: string;
  readonly model: string | null;
  /** Null: the engine has said nothing of it. */
  readonly usedTokens: number | null;
  readonly windowTokens: number | null;
  /** When the engine last summed the chat up by itself, or it was last started over from its summary. */
  readonly compactedAt: string | null;
}

/** One reading per chat, also in a room (table thread_context, v63). */
export class ThreadContextStore {
  constructor(
    private readonly db: DatabaseSync,
    private readonly now: () => Date = () => new Date(),
  ) {}

  get(threadId: string): ThreadContext | null {
    const row = this.db
      .prepare(
        `SELECT engine, model, used_tokens AS usedTokens, window_tokens AS windowTokens, compacted_at AS compactedAt
         FROM thread_context WHERE thread_id = ?`,
      )
      .get(threadId) as unknown as ThreadContext | undefined;
    return row ? { ...row } : null;
  }

  /**
   * Keeps what the engine said. Null when a run starts and its engine has said nothing yet: the
   * reading stands, except that another engine clears it and another model may have another window.
   */
  put(threadId: string, by: { readonly engine: string; readonly model: string | null }, reading: EngineContextReading | null): void {
    const before = this.get(threadId);
    const sameEngine = before?.engine === by.engine;
    const sameModel = sameEngine && before.model === by.model;
    const at = this.now().toISOString();
    this.db
      .prepare(
        `INSERT INTO thread_context (thread_id, engine, model, used_tokens, window_tokens, compacted_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT (thread_id) DO UPDATE SET engine = excluded.engine, model = excluded.model, used_tokens = excluded.used_tokens,
           window_tokens = excluded.window_tokens, compacted_at = excluded.compacted_at, updated_at = excluded.updated_at`,
      )
      .run(
        threadId,
        by.engine,
        by.model,
        reading?.usedTokens ?? (sameEngine ? before.usedTokens : null),
        reading?.windowTokens ?? (sameModel ? before.windowTokens : null),
        reading?.compacted === true ? at : sameEngine ? before.compactedAt : null,
        at,
      );
  }

  /** The chat's session starts over from its summary, so how full it is now is not known yet. */
  startedOver(threadId: string): void {
    const at = this.now().toISOString();
    this.db.prepare('UPDATE thread_context SET used_tokens = NULL, compacted_at = ?, updated_at = ? WHERE thread_id = ?').run(at, at, threadId);
  }
}
