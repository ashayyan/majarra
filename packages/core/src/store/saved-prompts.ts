import { randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { SAVED_PROMPTS_MAX, type SavedPrompt } from '@majarra/shared';

/** FULL: SAVED_PROMPTS_MAX are kept. NOT_FOUND: the one to change is gone. */
export class SavedPromptError extends Error {
  constructor(readonly code: 'FULL' | 'NOT_FOUND') {
    super(code);
    this.name = 'SavedPromptError';
  }
}

/** Messages the person wrote once and uses again (table saved_prompt, v63). Each call answers the whole list, by name. */
export class SavedPrompts {
  constructor(
    private readonly db: DatabaseSync,
    private readonly now: () => Date = () => new Date(),
  ) {}

  list(): SavedPrompt[] {
    const rows = this.db.prepare('SELECT id, name, text FROM saved_prompt ORDER BY name COLLATE NOCASE, created_at, rowid').all();
    return rows.map((row) => ({ ...row }) as unknown as SavedPrompt);
  }

  /** Adds a prompt, or with `id` changes that one. */
  save({ id, name, text }: { readonly id?: string | undefined; readonly name: string; readonly text: string }): SavedPrompt[] {
    if (id !== undefined) {
      const { changes } = this.db.prepare('UPDATE saved_prompt SET name = ?, text = ? WHERE id = ?').run(name, text, id);
      if (Number(changes) === 0) throw new SavedPromptError('NOT_FOUND');
      return this.list();
    }
    const { n } = this.db.prepare('SELECT COUNT(*) AS n FROM saved_prompt').get() as { n: number };
    if (n >= SAVED_PROMPTS_MAX) throw new SavedPromptError('FULL');
    this.db.prepare('INSERT INTO saved_prompt (id, name, text, created_at) VALUES (?, ?, ?, ?)').run(randomUUID(), name, text, this.now().toISOString());
    return this.list();
  }

  remove(id: string): SavedPrompt[] {
    this.db.prepare('DELETE FROM saved_prompt WHERE id = ?').run(id);
    return this.list();
  }
}
