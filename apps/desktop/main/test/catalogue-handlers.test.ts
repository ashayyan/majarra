/**
 * P11-B3: catalogue.* through the dispatcher, the real CatalogueStore and a local registry.
 * Search reads the copy on the device; refresh reads the registry once even when asked twice,
 * and a registry that fails becomes one code with nothing from below.
 */
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { DatabaseSync } from 'node:sqlite';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { RegistryClient, VETTED, openDatabase, runMigrations } from '@majarra/core';
import { createCatalogueService } from '../src/catalogue.js';
import { createDefaultHandlers, type CatalogueForIpc } from '../src/handlers.js';
import { createIpcDispatcher } from '../src/ipc-router.js';

const WEATHER = {
  server: { name: 'io.github.someone/weather', title: 'Weather', description: 'Forecasts.', version: '1.0.0', remotes: [{ type: 'streamable-http', url: 'https://weather.example.com/mcp' }] },
  _meta: { 'io.modelcontextprotocol.registry/official': { status: 'active', isLatest: true, updatedAt: '2026-12-01T00:00:00Z' } },
};

let db: DatabaseSync;
let server: Server | null = null;
beforeEach(() => {
  db = openDatabase(':memory:');
  runMigrations(db);
});
afterEach(async () => {
  db.close();
  await new Promise<void>((resolve) => (server ? server.close(() => resolve()) : resolve()));
  server = null;
});

async function registry(answer: () => { status?: number; body: string }): Promise<{ base: string; hits: () => number }> {
  let hits = 0;
  server = createServer((_req, res) => {
    hits += 1;
    const out = answer();
    setTimeout(() => {
      res.writeHead(out.status ?? 200, { 'content-type': 'application/json' });
      res.end(out.body);
    }, 20);
  });
  await new Promise<void>((resolve) => server?.listen(0, '127.0.0.1', resolve));
  return { base: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, hits: () => hits };
}

function dispatcher(catalogue: CatalogueForIpc) {
  const errors: unknown[] = [];
  const dispatch = createIpcDispatcher(createDefaultHandlers({ appVersion: 't', catalogue }), { onError: (_c, e) => errors.push(e) });
  return { dispatch, errors };
}

describe('catalogue.* handlers (P11-B3)', () => {
  it('searches the vetted list before any refresh, then the kept copy after one', async () => {
    const { base, hits } = await registry(() => ({ body: JSON.stringify({ servers: [WEATHER], metadata: {} }) }));
    const { dispatch } = dispatcher(createCatalogueService({ db, client: new RegistryClient({ baseUrl: base }) }));
    const before = await dispatch('catalogue.search', { query: 'weather' });
    expect(before).toEqual({ ok: true, data: { entries: [], total: 0, status: { count: 0, syncedAt: null, fullAt: null } } });
    const first = await dispatch('catalogue.search', { limit: 2 });
    expect(first).toMatchObject({ ok: true, data: { total: VETTED.length, entries: [{ id: VETTED[0]?.id, tier: 'vetted' }, { id: VETTED[1]?.id }] } });

    const [a, b] = await Promise.all([dispatch('catalogue.refresh', {}), dispatch('catalogue.refresh', {})]);
    expect(a).toMatchObject({ ok: true, data: { count: 1 } });
    expect(b).toEqual(a);
    expect(hits()).toBe(1);

    const after = await dispatch('catalogue.search', { query: 'weather' });
    expect(after).toMatchObject({ ok: true, data: { total: 1, entries: [{ id: 'io.github.someone/weather', tier: 'community', url: 'https://weather.example.com/mcp' }] } });
  });

  it('answers CATALOGUE_UNAVAILABLE when the registry fails, and keeps the copy', async () => {
    const { base } = await registry(() => ({ status: 503, body: '{"secret":"from below"}' }));
    const { dispatch, errors } = dispatcher(createCatalogueService({ db, client: new RegistryClient({ baseUrl: base }) }));
    const refreshed = await dispatch('catalogue.refresh', {});
    expect(refreshed).toEqual({ ok: false, error: { code: 'CATALOGUE_UNAVAILABLE', message: 'The connector list could not be read just now' } });
    expect(JSON.stringify(refreshed)).not.toContain('from below');
    expect(errors).toEqual([]);
    expect(await dispatch('catalogue.search', {})).toMatchObject({ ok: true, data: { total: VETTED.length } });
  });

  it('lets only schema fields through, and leaves out an entry that does not fit', async () => {
    const good = { ...VETTED[0], extra: 'nope' };
    const bad = { ...VETTED[1], url: 'http://plain.example.com/mcp' };
    const { dispatch } = dispatcher({
      search: () => ({ entries: [good, bad], total: 2, status: { count: 0, syncedAt: null, fullAt: null } }),
      refresh: async () => ({ count: 0, syncedAt: null, fullAt: null }),
    });
    const found = await dispatch('catalogue.search', {});
    expect(found).toMatchObject({ ok: true, data: { total: 2 } });
    const entries = (found as { data: { entries: Record<string, unknown>[] } }).data.entries;
    expect(entries.map((e) => e.id)).toEqual([VETTED[0]?.id]);
    expect(entries[0]).not.toHaveProperty('extra');
  });

  it('answers NOT_IMPLEMENTED without a catalogue', async () => {
    const dispatch = createIpcDispatcher(createDefaultHandlers({ appVersion: 't' }));
    expect(await dispatch('catalogue.search', {})).toMatchObject({ ok: false, error: { code: 'NOT_IMPLEMENTED' } });
    expect(await dispatch('catalogue.refresh', {})).toMatchObject({ ok: false, error: { code: 'NOT_IMPLEMENTED' } });
  });
});
