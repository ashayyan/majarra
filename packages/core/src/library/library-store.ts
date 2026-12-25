import { randomUUID } from 'node:crypto';
import path from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { isDeepStrictEqual } from 'node:util';
import type { DocumentWords, LIBRARY_SOURCES, LibraryItem } from '@majarra/shared';
import { normalizeForSearch } from '../memory/memory-store.js';
import type { Redactor } from '../secrets/redact.js';
import { inSavepoint } from '../store/bots.js';

/**
 * What the bots made, in one list that lasts: files, boards and links (tables of v62). The words of
 * an item can be searched. What leads to it (`ref`: a file's real path, a board's id, an address) is
 * for main alone.
 */

export type LibrarySource = (typeof LIBRARY_SOURCES)[number];

export interface LibraryRecord {
  readonly kind: string;
  readonly title: string;
  readonly name: string;
  readonly source: LibrarySource;
  readonly ref: string;
  readonly botId: string | null;
  readonly threadId: string | null;
  readonly bytes?: number | null;
  /** What the search finds it by, beside its title and name. */
  readonly body?: string;
  /** A document as its blocks or slides, so that it can be read and changed here. */
  readonly words?: DocumentWords;
  /** The sha256 of the file. Another one than before means that kept words are no longer the file's. */
  readonly hash?: string | null;
}

/** An item as the window shows it, without `missing`: only main looks at the disk. */
export type LibraryEntry = Omit<LibraryItem, 'missing'> & { readonly ref: string; readonly hash: string | null };
export type LibraryQuery = { readonly [K in 'find' | 'kind' | 'botId' | 'before']?: string | undefined };

export const LIBRARY_PAGE = 50;
export const LIBRARY_BODY_MAX = 100_000;
const TITLE_MAX = 200;
const NAME_MAX = 300;
const FIND_WORDS_MAX = 12;

interface Row {
  id: string;
  seq: number;
  kind: string;
  title: string;
  name: string;
  source: LibrarySource;
  ref: string;
  bot_id: string | null;
  thread_id: string | null;
  bytes: number | null;
  has_words: number;
  file_hash: string | null;
  kept: number;
  updated_at: string;
}

const COLUMNS = `i.id, i.seq, i.kind, i.title, i.name, i.source, i.ref, i.bot_id, i.bytes, i.words_json IS NOT NULL AS has_words, i.file_hash, i.kept, i.updated_at,
  (SELECT t.id FROM thread t WHERE t.id = i.thread_id AND t.deleted_at IS NULL) AS thread_id`;

const entryOf = (row: Row): LibraryEntry => ({
  id: row.id,
  kind: row.kind,
  title: row.title,
  name: row.name,
  source: row.source,
  ...(row.source === 'board' && { boardId: row.ref }),
  botId: row.bot_id,
  threadId: row.thread_id,
  bytes: row.bytes,
  at: row.updated_at,
  kept: row.kept === 1,
  words: row.has_words === 1,
  ref: row.ref,
  hash: row.file_hash,
});

export interface LibraryStoreOptions {
  readonly db: DatabaseSync;
  readonly redactor: Redactor;
  /** Called after every change. */
  readonly onChange?: () => void;
  readonly now?: () => number;
  readonly newId?: () => string;
}

export class LibraryStore {
  readonly #db: DatabaseSync;
  readonly #redactor: Redactor;
  readonly #onChange: () => void;
  readonly #now: () => number;
  readonly #newId: () => string;

  constructor(options: LibraryStoreOptions) {
    this.#db = options.db;
    this.#redactor = options.redactor;
    this.#onChange = options.onChange ?? (() => undefined);
    this.#now = options.now ?? Date.now;
    this.#newId = options.newId ?? randomUUID;
  }

  /** Makes an item, or brings the one with this source and ref up to date. Answers its id. */
  record(item: LibraryRecord): string {
    const title = this.#redactor.text(item.title).slice(0, TITLE_MAX);
    const name = this.#redactor.text(item.name).slice(0, NAME_MAX);
    // A document that holds a secret is not kept as words: the file alone has them.
    const words = item.words && isDeepStrictEqual(this.#redactor.value(item.words), item.words) ? JSON.stringify(item.words) : null;
    const hash = item.hash ?? null;
    const id = inSavepoint(this.#db, () => {
      const old = this.#db.prepare('SELECT seq, id, file_hash FROM library_item WHERE source = ? AND ref = ?').get(item.source, item.ref) as { seq: number; id: string; file_hash: string | null } | undefined;
      const at = this.#tick();
      if (!old) {
        const made = this.#newId();
        const { lastInsertRowid } = this.#db
          .prepare('INSERT INTO library_item (id, kind, title, name, source, ref, bot_id, thread_id, bytes, words_json, file_hash, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
          .run(made, item.kind, title, name, item.source, item.ref, item.botId, item.threadId, item.bytes ?? null, words, hash, at, at);
        this.#index(Number(lastInsertRowid), title, name, this.#searched(item.body ?? ''));
        return made;
      }
      const same = item.words === undefined && hash !== null && hash === old.file_hash;
      this.#db
        .prepare(
          `UPDATE library_item SET kind = ?, title = ?, name = ?, bot_id = ?, thread_id = ?, bytes = ?, file_hash = ?, updated_at = ?,
             words_json = ${same ? 'words_json' : '?'}, kept = ${item.words === undefined ? 'kept' : '0'} WHERE seq = ?`,
        )
        .run(item.kind, title, name, item.botId, item.threadId, item.bytes ?? null, hash, at, ...(same ? [] : [words]), old.seq);
      const indexed = this.#unindex(old.seq);
      this.#index(old.seq, title, name, item.body === undefined ? indexed : this.#searched(item.body));
      return old.id;
    });
    this.#onChange();
    return id;
  }

  /** The newest first. `before` is the `at` of the last item of the page before. */
  list({ find, kind, botId, before }: LibraryQuery = {}, limit = LIBRARY_PAGE): { readonly items: LibraryEntry[]; readonly more: boolean } {
    const where: string[] = [];
    const values: string[] = [];
    const add = (sql: string, value: string | undefined): void => {
      if (value === undefined) return;
      where.push(sql);
      values.push(value);
    };
    if (find?.trim()) {
      const terms = (normalizeForSearch(find).match(/[\p{L}\p{N}]+/gu) ?? []).slice(0, FIND_WORDS_MAX);
      if (terms.length === 0) return { items: [], more: false };
      add('i.seq IN (SELECT rowid FROM library_fts WHERE library_fts MATCH ?)', terms.map((t) => `"${t}"*`).join(' AND '));
    }
    add('i.kind = ?', kind);
    add('i.bot_id = ?', botId);
    add('i.updated_at < ?', before);
    const rows = this.#db
      .prepare(`SELECT ${COLUMNS} FROM library_item i ${where.length > 0 ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY i.updated_at DESC LIMIT ?`)
      .all(...values, limit + 1) as unknown as Row[];
    return { items: rows.slice(0, limit).map(entryOf), more: rows.length > limit };
  }

  /** The documents whose words are kept, the newest first. */
  documents(limit: number): LibraryEntry[] {
    return (this.#db.prepare(`SELECT ${COLUMNS} FROM library_item i WHERE i.source = 'file' AND i.words_json IS NOT NULL ORDER BY i.updated_at DESC LIMIT ?`).all(limit) as unknown as Row[]).map(entryOf);
  }

  get(id: string): LibraryEntry | null {
    const row = this.#db.prepare(`SELECT ${COLUMNS} FROM library_item i WHERE i.id = ?`).get(id) as Row | undefined;
    return row ? entryOf(row) : null;
  }

  at(source: LibrarySource, ref: string): LibraryEntry | null {
    const row = this.#db.prepare(`SELECT ${COLUMNS} FROM library_item i WHERE i.source = ? AND i.ref = ?`).get(source, ref) as Row | undefined;
    return row ? entryOf(row) : null;
  }

  words(id: string): DocumentWords | null {
    const row = this.#db.prepare('SELECT words_json FROM library_item WHERE id = ?').get(id) as { words_json: string | null } | undefined;
    return row?.words_json ? (JSON.parse(row.words_json) as DocumentWords) : null;
  }

  /** Takes an item off the list. What it leads to stays. */
  forget(id: string): void {
    this.#run('DELETE FROM library_item WHERE id = ?', id);
  }

  forgetAt(source: LibrarySource, ref: string): void {
    this.#run('DELETE FROM library_item WHERE source = ? AND ref = ?', source, ref);
  }

  /** Takes off a file, or every file in a folder that is gone. */
  forgetFiles(at: string): void {
    for (const { id } of this.#under(at)) this.#db.prepare('DELETE FROM library_item WHERE id = ?').run(id);
    this.#onChange();
  }

  setKept(id: string, kept: boolean): void {
    this.#run('UPDATE library_item SET kept = ? WHERE id = ?', kept ? 1 : 0, id);
  }

  /** A file or a folder got another path: the items follow. */
  moved(from: string, to: string): void {
    inSavepoint(this.#db, () => {
      for (const { id, seq, title, ref } of this.#under(from)) {
        const at = to + ref.slice(from.length);
        const name = this.#redactor.text(path.basename(at)).slice(0, NAME_MAX);
        this.#db.prepare("DELETE FROM library_item WHERE source = 'file' AND ref = ?").run(at);
        this.#db.prepare('UPDATE library_item SET ref = ?, name = ? WHERE id = ?').run(at, name, id);
        this.#index(seq, title, name, this.#unindex(seq));
      }
    });
    this.#onChange();
  }

  #under(at: string): Pick<Row, 'id' | 'seq' | 'title' | 'ref'>[] {
    const inside = at.endsWith(path.sep) ? at : at + path.sep;
    return this.#db.prepare("SELECT id, seq, title, ref FROM library_item WHERE source = 'file' AND (ref = ? OR substr(ref, 1, ?) = ?)").all(at, inside.length, inside) as unknown as Pick<Row, 'id' | 'seq' | 'title' | 'ref'>[];
  }

  #run(sql: string, ...values: (string | number)[]): void {
    if (this.#db.prepare(sql).run(...values).changes !== 0) this.#onChange();
  }

  /** What the search keeps of a text. */
  #searched(body: string): string {
    return normalizeForSearch(this.#redactor.text(body).slice(0, LIBRARY_BODY_MAX));
  }

  #index(seq: number, title: string, name: string, searched: string): void {
    this.#db.prepare('INSERT INTO library_fts (rowid, title, name, body) VALUES (?, ?, ?, ?)').run(seq, normalizeForSearch(title), normalizeForSearch(name), searched);
  }

  /** Takes an item out of the search, and answers what was kept of its text. */
  #unindex(seq: number): string {
    const row = this.#db.prepare('SELECT body FROM library_fts WHERE rowid = ?').get(seq) as { body: string } | undefined;
    this.#db.prepare('DELETE FROM library_fts WHERE rowid = ?').run(seq);
    return row?.body ?? '';
  }

  /** A time later than every other, so that a page starts where the one before ended. */
  #tick(): string {
    const { last } = this.#db.prepare('SELECT MAX(updated_at) AS last FROM library_item').get() as { last: string | null };
    return new Date(Math.max(this.#now(), last === null ? 0 : Date.parse(last) + 1)).toISOString();
  }
}
