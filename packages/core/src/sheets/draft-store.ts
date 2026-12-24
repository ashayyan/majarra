import type { DatabaseSync } from 'node:sqlite';

/** Unsaved edits of a file, kept for a restart (table sheet_draft, v62). */
export interface KeptDraft {
  readonly path: string;
  /** The sha256 of the file the edits were made on. */
  readonly baseHash: string;
  readonly draft: string;
}

export class DraftStore {
  constructor(
    private readonly db: DatabaseSync,
    private readonly now: () => Date = () => new Date(),
  ) {}

  get(key: string): KeptDraft | null {
    const row = this.db.prepare('SELECT path, base_hash, ops_json FROM sheet_draft WHERE path_key = ?').get(key) as { path: string; base_hash: string; ops_json: string } | undefined;
    return row ? { path: row.path, baseHash: row.base_hash, draft: row.ops_json } : null;
  }

  put(key: string, { path, baseHash, draft }: KeptDraft): void {
    this.db
      .prepare(
        `INSERT INTO sheet_draft (path_key, path, base_hash, ops_json, updated_at) VALUES (?, ?, ?, ?, ?)
         ON CONFLICT (path_key) DO UPDATE SET path = excluded.path, base_hash = excluded.base_hash, ops_json = excluded.ops_json, updated_at = excluded.updated_at`,
      )
      .run(key, path, baseHash, draft, this.now().toISOString());
  }

  remove(key: string): void {
    this.db.prepare('DELETE FROM sheet_draft WHERE path_key = ?').run(key);
  }
}
