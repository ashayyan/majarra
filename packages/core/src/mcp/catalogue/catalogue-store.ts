import type { DatabaseSync } from 'node:sqlite';
import {
  CATALOGUE_DESCRIPTION_MAX,
  CATALOGUE_TITLE_MAX,
  VETTED,
  vettedFor,
  type CatalogueEntry,
} from './catalogue.js';
import type { RegistryChanges, RegistryClient } from './registry-client.js';

/**
 * P11-B3: the community catalogue kept in SQLite (migration 19), searched on the device.
 * The vetted list is not stored: it ships with the app and always comes first. A sync reads
 * everything once a week and only what changed (`updated_since`, with an hour of overlap) in
 * between; an incomplete full read never wipes what is already kept.
 */

export const CATALOGUE_PAGE_MAX = 100;
export const CATALOGUE_QUERY_MAX = 100;
const FULL_EVERY_MS = 7 * 24 * 60 * 60 * 1000;
const OVERLAP_MS = 60 * 60 * 1000;

export interface CatalogueStatus {
  /** Community entries kept on the device. */
  readonly count: number;
  /** When the last sync of any kind finished, or null before the first. */
  readonly syncedAt: string | null;
  readonly fullAt: string | null;
}

export interface CatalogueSearch {
  readonly entries: readonly CatalogueEntry[];
  /** Matching entries in all, vetted and community. */
  readonly total: number;
}

interface Row {
  id: string;
  title: string;
  description: string;
  url: string;
  website_url: string | null;
  own_domain: number;
}

function searchText(entry: CatalogueEntry): string {
  return `${entry.title} ${entry.id} ${entry.description}`.toLowerCase();
}

function likePattern(query: string): string {
  return `%${query.toLowerCase().replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
}

function vettedMatches(query: string): CatalogueEntry[] {
  const q = query.toLowerCase();
  return VETTED.filter((e) => q === '' || searchText(e).includes(q));
}

export class CatalogueStore {
  readonly #db: DatabaseSync;
  readonly #now: () => Date;

  constructor(options: { readonly db: DatabaseSync; readonly now?: () => Date }) {
    this.#db = options.db;
    this.#now = options.now ?? (() => new Date());
  }

  status(): CatalogueStatus {
    const row = this.#db.prepare('SELECT full_at, synced_at FROM catalogue_sync WHERE id = 1').get() as
      | { full_at: string | null; synced_at: string | null }
      | undefined;
    const count = (this.#db.prepare('SELECT COUNT(*) AS n FROM catalogue_entry').get() as { n: number }).n;
    return { count, syncedAt: row?.synced_at ?? null, fullAt: row?.full_at ?? null };
  }

  /**
   * Vetted matches first (in list order), then community matches by title. `query` matches title,
   * name and description, case-insensitive, as plain text (no wildcards).
   */
  search(input: { readonly query?: string; readonly offset?: number; readonly limit?: number } = {}): CatalogueSearch {
    const query = (input.query ?? '').trim().slice(0, CATALOGUE_QUERY_MAX);
    const limit = Math.max(1, Math.min(Math.trunc(input.limit ?? 50), CATALOGUE_PAGE_MAX));
    const offset = Math.max(0, Math.trunc(input.offset ?? 0));
    const vetted = vettedMatches(query);
    const pattern = likePattern(query);
    const community = (
      this.#db.prepare("SELECT COUNT(*) AS n FROM catalogue_entry WHERE search_text LIKE ? ESCAPE '\\'").get(pattern) as { n: number }
    ).n;
    const fromVetted = vetted.slice(offset, offset + limit);
    const rest = limit - fromVetted.length;
    const communityOffset = Math.max(0, offset - vetted.length);
    const rows =
      rest > 0
        ? (this.#db
            .prepare(
              "SELECT id, title, description, url, website_url, own_domain FROM catalogue_entry WHERE search_text LIKE ? ESCAPE '\\' ORDER BY title COLLATE NOCASE, id LIMIT ? OFFSET ?",
            )
            .all(pattern, rest, communityOffset) as unknown as Row[])
        : [];
    const entries: CatalogueEntry[] = [
      ...fromVetted,
      ...rows.map((r) => ({
        id: r.id,
        title: r.title,
        description: r.description,
        url: r.url,
        tier: 'community' as const,
        category: 'other' as const,
        websiteUrl: r.website_url,
        ownDomain: r.own_domain === 1,
      })),
    ];
    return { entries, total: vetted.length + community };
  }

  /** The entry for a name, vetted or kept, or null. */
  get(id: string): CatalogueEntry | null {
    const vetted = VETTED.find((e) => e.id === id);
    if (vetted) return vetted;
    const row = this.#db
      .prepare('SELECT id, title, description, url, website_url, own_domain FROM catalogue_entry WHERE id = ?')
      .get(id) as Row | undefined;
    if (!row) return null;
    return {
      id: row.id,
      title: row.title,
      description: row.description,
      url: row.url,
      tier: 'community',
      category: 'other',
      websiteUrl: row.website_url,
      ownDomain: row.own_domain === 1,
    };
  }

  /**
   * Write what a sync read. A complete full read replaces everything kept; any other read only
   * adds, updates and drops what it names. Vetted addresses are never stored as community entries.
   */
  apply(changes: RegistryChanges, mode: 'full' | 'incremental'): CatalogueStatus {
    const at = this.#now().toISOString();
    const insert = this.#db.prepare(
      `INSERT INTO catalogue_entry (id, title, description, url, website_url, own_domain, search_text)
       VALUES (?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET title = excluded.title, description = excluded.description, url = excluded.url,
         website_url = excluded.website_url, own_domain = excluded.own_domain, search_text = excluded.search_text`,
    );
    const remove = this.#db.prepare('DELETE FROM catalogue_entry WHERE id = ?');
    this.#db.exec('BEGIN IMMEDIATE');
    try {
      if (mode === 'full' && changes.complete) this.#db.exec('DELETE FROM catalogue_entry');
      for (const id of changes.removed) remove.run(id);
      for (const e of changes.entries) {
        if (e.tier !== 'community' || vettedFor(e.url) !== null) {
          remove.run(e.id);
          continue;
        }
        const title = e.title.slice(0, CATALOGUE_TITLE_MAX) || e.id.slice(0, CATALOGUE_TITLE_MAX);
        insert.run(e.id, title, e.description.slice(0, CATALOGUE_DESCRIPTION_MAX), e.url, e.websiteUrl, e.ownDomain ? 1 : 0, searchText(e));
      }
      const full = mode === 'full' && changes.complete;
      this.#db
        .prepare(
          `INSERT INTO catalogue_sync (id, full_at, synced_at) VALUES (1, ?, ?)
           ON CONFLICT(id) DO UPDATE SET full_at = COALESCE(excluded.full_at, catalogue_sync.full_at), synced_at = excluded.synced_at`,
        )
        .run(full ? at : null, at);
      this.#db.exec('COMMIT');
    } catch (error) {
      this.#db.exec('ROLLBACK');
      throw error;
    }
    return this.status();
  }

  /** Full or incremental, as the time since the last full read says. */
  syncMode(): { readonly mode: 'full' | 'incremental'; readonly updatedSince?: string } {
    const { fullAt, syncedAt } = this.status();
    const now = this.#now().getTime();
    if (fullAt === null || syncedAt === null || now - Date.parse(fullAt) >= FULL_EVERY_MS) return { mode: 'full' };
    return { mode: 'incremental', updatedSince: new Date(Date.parse(syncedAt) - OVERLAP_MS).toISOString() };
  }

  /** Read the registry and keep what it says. Errors are the client's CatalogueError codes. */
  async sync(client: RegistryClient, options: { readonly signal?: AbortSignal } = {}): Promise<CatalogueStatus> {
    const plan = this.syncMode();
    const changes = await client.changes({
      ...(plan.updatedSince !== undefined && { updatedSince: plan.updatedSince }),
      ...(options.signal && { signal: options.signal }),
    });
    return this.apply(changes, plan.mode);
  }
}
