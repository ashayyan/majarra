import { randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';

export interface AddedFolder {
  readonly id: string;
  readonly name: string;
  readonly path: string;
}

/** Folders the person added to look through here (table library_folder, v62). Bots get no access by it. */
export class FolderStore {
  constructor(
    private readonly db: DatabaseSync,
    private readonly now: () => Date = () => new Date(),
  ) {}

  list(): AddedFolder[] {
    return this.db.prepare('SELECT id, name, path FROM library_folder ORDER BY added_at, name').all() as unknown as AddedFolder[];
  }

  get(id: string): AddedFolder | null {
    return this.list().find((f) => f.id === id) ?? null;
  }

  /** A folder that is there already is not added twice. */
  add({ name, path }: Omit<AddedFolder, 'id'>): void {
    this.db.prepare('INSERT INTO library_folder (id, name, path, added_at) VALUES (?, ?, ?, ?) ON CONFLICT (path) DO NOTHING').run(randomUUID(), name.slice(0, 255), path, this.now().toISOString());
  }

  remove(id: string): void {
    this.db.prepare('DELETE FROM library_folder WHERE id = ?').run(id);
  }
}
