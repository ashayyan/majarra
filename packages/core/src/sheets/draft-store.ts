import path from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { inSavepoint } from '../store/bots.js';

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

  put(key: string, { path: at, baseHash, draft }: KeptDraft): void {
    this.db
      .prepare(
        `INSERT INTO sheet_draft (path_key, path, base_hash, ops_json, updated_at) VALUES (?, ?, ?, ?, ?)
         ON CONFLICT (path_key) DO UPDATE SET path = excluded.path, base_hash = excluded.base_hash, ops_json = excluded.ops_json, updated_at = excluded.updated_at`,
      )
      .run(key, at, baseHash, draft, this.now().toISOString());
  }

  remove(key: string): void {
    this.db.prepare('DELETE FROM sheet_draft WHERE path_key = ?').run(key);
  }

  /** A file or a folder has another path: the edits of what is there follow. */
  moved(from: { readonly path: string; readonly key: string }, to: { readonly path: string; readonly key: string }): void {
    inSavepoint(this.db, () => {
      const rows = this.db.prepare('SELECT path_key, path FROM sheet_draft').all() as { path_key: string; path: string }[];
      for (const row of rows.filter(({ path_key: key }) => key === from.key || key.startsWith(from.key + path.sep))) {
        const key = to.key + row.path_key.slice(from.key.length);
        this.remove(key);
        this.db.prepare('UPDATE sheet_draft SET path_key = ?, path = ? WHERE path_key = ?').run(key, to.path + row.path.slice(from.path.length), row.path_key);
      }
    });
  }
}
