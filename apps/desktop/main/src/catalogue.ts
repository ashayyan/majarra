import type { DatabaseSync } from 'node:sqlite';
import { CatalogueStore, RegistryClient, type CatalogueSearch, type CatalogueStatus } from '@majarra/core';

/**
 * P11-B3: the connector catalogue for main. Search reads the copy on the device; refresh reads the
 * official MCP registry and keeps what it says. Two refreshes never run at once: a second asks
 * for the first one's answer. Nothing about the person is sent to the registry.
 */
export interface CatalogueService {
  search(input: { readonly query?: string | undefined; readonly offset?: number | undefined; readonly limit?: number | undefined }): CatalogueSearch & {
    readonly status: CatalogueStatus;
  };
  refresh(): Promise<CatalogueStatus>;
  abort(): void;
}

export function createCatalogueService(options: { readonly db: DatabaseSync; readonly client?: RegistryClient; readonly now?: () => Date }): CatalogueService {
  const store = new CatalogueStore({ db: options.db, ...(options.now && { now: options.now }) });
  const client = options.client ?? new RegistryClient();
  let running: Promise<CatalogueStatus> | null = null;
  let controller = new AbortController();
  return {
    search: (input) => ({
      ...store.search({
        ...(input.query !== undefined && { query: input.query }),
        ...(input.offset !== undefined && { offset: input.offset }),
        ...(input.limit !== undefined && { limit: input.limit }),
      }),
      status: store.status(),
    }),
    refresh: () => {
      running ??= store.sync(client, { signal: controller.signal }).finally(() => {
        running = null;
      });
      return running;
    },
    abort: () => {
      controller.abort();
      controller = new AbortController();
    },
  };
}
