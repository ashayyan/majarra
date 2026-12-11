import { CatalogueError, readRegistryPage, type CatalogueEntry } from './catalogue.js';

/** What a sync read: entries to keep and names to drop. */
export interface RegistryChanges {
  readonly entries: readonly CatalogueEntry[];
  readonly removed: readonly string[];
  /** False when the read stopped at `maxPages` with more pages left. */
  readonly complete: boolean;
}

/**
 * P11-B3: reads the official MCP registry's public list (GET /v0.1/servers, latest versions only).
 * Read-only, no sign-in, nothing about the person is sent but the search words they typed.
 * Each page is capped in size and time; a search stops after a few pages, a full sync after
 * `maxPages`, so a huge or hostile answer cannot stall the app. Measured 2026-12-11: a full sync
 * read 18,547 connectable servers in 4.6 s; merging took 32 ms and a search 24 ms.
 */

export const REGISTRY_BASE_URL = 'https://registry.modelcontextprotocol.io';
export const REGISTRY_PAGE_MAX_BYTES = 4 * 1024 * 1024;
export const REGISTRY_SEARCH_MAX = 100;

export interface RegistryClientOptions {
  readonly baseUrl?: string;
  readonly fetch?: typeof fetch;
  readonly timeoutMs?: number;
  readonly maxBytes?: number;
}

export interface RegistryListOptions {
  /** Words to search server names for (the registry's own search). */
  readonly search?: string;
  /** Pages to read at most (100 servers each). Default 3 for a search, 400 for a full sync. */
  readonly maxPages?: number;
  /** Only servers changed since this time (RFC 3339), for an incremental sync. */
  readonly updatedSince?: string;
  readonly signal?: AbortSignal;
}

export class RegistryClient {
  readonly #baseUrl: string;
  readonly #fetch: typeof fetch;
  readonly #timeoutMs: number;
  readonly #maxBytes: number;

  constructor(options: RegistryClientOptions = {}) {
    const base = new URL(options.baseUrl ?? REGISTRY_BASE_URL);
    if (base.protocol !== 'https:' && !(base.protocol === 'http:' && base.hostname === '127.0.0.1')) {
      throw new CatalogueError('UNAVAILABLE');
    }
    this.#baseUrl = base.toString().replace(/\/$/, '');
    this.#fetch = options.fetch ?? globalThis.fetch.bind(globalThis);
    this.#timeoutMs = options.timeoutMs ?? 15_000;
    this.#maxBytes = options.maxBytes ?? REGISTRY_PAGE_MAX_BYTES;
  }

  /** Connectable servers, latest versions only, in the registry's order. */
  async list(options: RegistryListOptions = {}): Promise<CatalogueEntry[]> {
    return [...(await this.changes(options)).entries];
  }

  /** Entries to keep and names to drop, page by page; see RegistryListOptions. */
  async changes(options: RegistryListOptions = {}): Promise<RegistryChanges> {
    const search = (options.search ?? '').trim().slice(0, REGISTRY_SEARCH_MAX);
    const maxPages = Math.max(1, Math.min(options.maxPages ?? (search ? 3 : 400), 1000));
    const since = options.updatedSince !== undefined && !Number.isNaN(Date.parse(options.updatedSince)) ? new Date(options.updatedSince).toISOString() : null;
    const entries: CatalogueEntry[] = [];
    const removed: string[] = [];
    let cursor: string | null = null;
    for (let page = 0; page < maxPages; page += 1) {
      const params = new URLSearchParams({ limit: '100', version: 'latest' });
      if (search) params.set('search', search);
      if (since) params.set('updated_since', since);
      if (cursor) params.set('cursor', cursor);
      const read = readRegistryPage(await this.#get(`${this.#baseUrl}/v0.1/servers?${params.toString()}`, options.signal));
      entries.push(...read.entries);
      removed.push(...read.removed);
      if (read.nextCursor === null || read.nextCursor === cursor) return { entries, removed, complete: true };
      cursor = read.nextCursor;
    }
    return { entries, removed, complete: false };
  }

  async #get(url: string, signal: AbortSignal | undefined): Promise<unknown> {
    const timeout = AbortSignal.timeout(this.#timeoutMs);
    const combined = signal ? AbortSignal.any([signal, timeout]) : timeout;
    let response: Response;
    try {
      response = await this.#fetch(url, { headers: { accept: 'application/json' }, redirect: 'error', signal: combined });
    } catch {
      throw new CatalogueError(timeout.aborted ? 'TIMEOUT' : 'UNAVAILABLE');
    }
    if (!response.ok) throw new CatalogueError('UNAVAILABLE');
    const declared = Number(response.headers.get('content-length') ?? '0');
    if (declared > this.#maxBytes) throw new CatalogueError('TOO_LARGE');
    const body = response.body;
    if (!body) throw new CatalogueError('BAD_RESPONSE');
    const reader = body.getReader();
    const chunks: Uint8Array[] = [];
    let size = 0;
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        size += value.byteLength;
        if (size > this.#maxBytes) {
          await reader.cancel();
          throw new CatalogueError('TOO_LARGE');
        }
        chunks.push(value);
      }
    } catch (error) {
      if (error instanceof CatalogueError) throw error;
      throw new CatalogueError(timeout.aborted ? 'TIMEOUT' : 'UNAVAILABLE');
    }
    try {
      return JSON.parse(Buffer.concat(chunks).toString('utf8')) as unknown;
    } catch {
      throw new CatalogueError('BAD_RESPONSE');
    }
  }
}
