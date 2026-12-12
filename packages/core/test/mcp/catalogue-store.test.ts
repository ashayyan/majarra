/**
 * P11-B3: the catalogue kept on the device (migration 19). A sync reads the registry in full once
 * a week and only what changed in between; search runs on the device, vetted entries first.
 */
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import { CATALOGUE_SETS, VETTED, readRegistryChange, type CatalogueEntry } from '../../src/mcp/catalogue/catalogue.js';
import { CatalogueStore, CATALOGUE_PAGE_MAX } from '../../src/mcp/catalogue/catalogue-store.js';
import { RegistryClient, type RegistryChanges } from '../../src/mcp/catalogue/registry-client.js';
import { MIGRATIONS, currentVersion, migrateDown, openDatabase, runMigrations } from '../../src/store/index.js';

type Db = ReturnType<typeof openDatabase>;

const tables = (db: Db): string[] =>
  (db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name").all() as { name: string }[]).map((t) => t.name);

function fresh(): Db {
  const db = openDatabase(':memory:');
  runMigrations(db);
  return db;
}

const item = (server: Record<string, unknown>, meta: Record<string, unknown> = {}) => ({
  server: { version: '1.0.0', ...server },
  _meta: {
    'io.modelcontextprotocol.registry/official': {
      status: 'active',
      isLatest: true,
      publishedAt: '2026-11-30T19:36:23Z',
      updatedAt: '2026-11-30T19:36:23Z',
      ...meta,
    },
  },
});

const community = (id: string, title: string, description = ''): CatalogueEntry => ({
  id,
  title,
  description,
  url: `https://${id.replace(/[^a-z0-9]/gi, '')}.example.com/mcp`,
  tier: 'community',
  category: 'other',
  websiteUrl: null,
  ownDomain: false,
});

const changes = (entries: CatalogueEntry[], removed: string[] = [], complete = true): RegistryChanges => ({ entries, removed, complete });

class Clock {
  constructor(public at: number) {}
  readonly now = (): Date => new Date(this.at);
}

describe('migration 19: catalogue', () => {
  it('is registered after connections, and goes up and down cleanly', () => {
    const i = MIGRATIONS.findIndex((m) => m.name === 'catalogue');
    expect(MIGRATIONS[i]?.version).toBe(19);
    expect(MIGRATIONS[i - 1]?.name).toBe('connections');
    const db = fresh();
    expect(currentVersion(db)).toBe(MIGRATIONS.at(-1)?.version);
    expect(tables(db)).toEqual(expect.arrayContaining(['catalogue_entry', 'catalogue_sync']));
    migrateDown(db, 18);
    expect(tables(db)).not.toContain('catalogue_entry');
    expect(tables(db)).not.toContain('catalogue_sync');
    runMigrations(db);
    expect(currentVersion(db)).toBe(MIGRATIONS.at(-1)?.version);
    db.close();
  });

  it('refuses rows that break the limits', () => {
    const db = fresh();
    const insert = (id: string, title: string, url: string, website: string | null = null) =>
      db
        .prepare('INSERT INTO catalogue_entry (id, title, description, url, website_url, own_domain, search_text) VALUES (?, ?, ?, ?, ?, 0, ?)')
        .run(id, title, '', url, website, title);
    insert('io.x/ok', 'Ok', 'https://ok.example.com/mcp');
    expect(() => insert('ab', 'Short', 'https://ok.example.com/mcp')).toThrow(/CHECK/);
    expect(() => insert('io.x/empty', '', 'https://ok.example.com/mcp')).toThrow(/CHECK/);
    expect(() => insert('io.x/http', 'Http', 'http://ok.example.com/mcp')).toThrow(/CHECK/);
    expect(() => insert('io.x/site', 'Site', 'https://ok.example.com/mcp', 'javascript:alert(1)')).toThrow(/CHECK/);
    expect(() => db.exec("INSERT INTO catalogue_sync (id, synced_at) VALUES (2, 'x')")).toThrow(/CHECK/);
    db.close();
  });
});

describe('readRegistryChange', () => {
  it('upserts the latest active version with an https Streamable HTTP address', () => {
    const change = readRegistryChange(
      item({ name: 'io.github.someone/weather', title: 'Weather', remotes: [{ type: 'streamable-http', url: 'https://weather.example.com/mcp' }] }),
    );
    expect(change && 'upsert' in change && change.upsert.id).toBe('io.github.someone/weather');
  });

  it('removes a deprecated or deleted server, or one with no usable address', () => {
    const remote = [{ type: 'streamable-http', url: 'https://weather.example.com/mcp' }];
    expect(readRegistryChange(item({ name: 'io.x/old', remotes: remote }, { status: 'deprecated' }))).toEqual({ remove: 'io.x/old' });
    expect(readRegistryChange(item({ name: 'io.x/gone', remotes: remote }, { status: 'deleted' }))).toEqual({ remove: 'io.x/gone' });
    expect(readRegistryChange(item({ name: 'io.x/local', packages: [{ registryType: 'npm' }] }))).toEqual({ remove: 'io.x/local' });
    expect(readRegistryChange(item({ name: 'io.x/plain', remotes: [{ type: 'streamable-http', url: 'http://plain.example.com/mcp' }] }))).toEqual({
      remove: 'io.x/plain',
    });
  });

  it('says nothing about an old version or a bad name', () => {
    const remote = [{ type: 'streamable-http', url: 'https://weather.example.com/mcp' }];
    expect(readRegistryChange(item({ name: 'io.x/weather', remotes: remote }, { isLatest: false }))).toBeNull();
    expect(readRegistryChange(item({ name: 'no slash', remotes: remote }))).toBeNull();
    expect(readRegistryChange({ server: 'x' })).toBeNull();
  });

  it('keeps Majarra’s own words for a vetted server', () => {
    const notion = VETTED.find((e) => e.id === 'com.notion/mcp');
    const change = readRegistryChange(
      item({ name: 'com.notion/mcp', title: 'Click here!', remotes: [{ type: 'streamable-http', url: 'https://mcp.notion.com/mcp' }] }),
    );
    expect(change).toEqual({ upsert: notion });
  });
});

describe('CatalogueStore', () => {
  it('starts empty, with vetted entries still searchable', () => {
    const db = fresh();
    const store = new CatalogueStore({ db });
    expect(store.status()).toEqual({ count: 0, syncedAt: null, fullAt: null });
    const all = store.search();
    expect(all.total).toBe(VETTED.length);
    expect(all.entries[0]).toEqual(VETTED[0]);
    expect(store.search({ query: 'notion' }).entries.map((e) => e.id)).toEqual(['com.notion/mcp']);
    db.close();
  });

  it('finds the small business set by its words, vetted apps only (P12-K5)', () => {
    const db = fresh();
    const store = new CatalogueStore({ db });
    store.apply(changes([community('io.x/shop', 'Small business shop')]), 'full');
    const found = store.search({ query: 'small business', limit: CATALOGUE_PAGE_MAX }).entries;
    const vetted = found.filter((e) => e.tier === 'vetted').map((e) => e.id);
    expect(vetted.sort()).toEqual([...CATALOGUE_SETS.small_business.ids].sort());
    // A community entry is found only by its own words, after the vetted ones.
    expect(found.at(-1)?.id).toBe('io.x/shop');
    db.close();
  });

  it('puts vetted first, then community by title, and pages across the two', () => {
    const db = fresh();
    const store = new CatalogueStore({ db });
    store.apply(changes([community('io.x/zebra', 'Zebra'), community('io.x/apple', 'apple'), community('io.x/mango', 'Mango')]), 'full');
    const all = store.search({ limit: CATALOGUE_PAGE_MAX });
    expect(all.total).toBe(VETTED.length + 3);
    expect(all.entries.slice(0, VETTED.length)).toEqual(VETTED);
    expect(all.entries.slice(VETTED.length).map((e) => e.title)).toEqual(['apple', 'Mango', 'Zebra']);
    const page = store.search({ offset: VETTED.length - 1, limit: 2 });
    expect(page.entries.map((e) => e.id)).toEqual([VETTED[VETTED.length - 1]?.id, 'io.x/apple']);
    expect(store.search({ offset: VETTED.length + 2, limit: 5 }).entries.map((e) => e.id)).toEqual(['io.x/zebra']);
    db.close();
  });

  it('searches title, name and description as plain text', () => {
    const db = fresh();
    const store = new CatalogueStore({ db });
    store.apply(
      changes([
        community('io.x/weather', 'Weather', 'Forecasts for any city'),
        community('io.x/pct', '100% uptime'),
        community('io.x/under_score', 'Under'),
      ]),
      'full',
    );
    expect(store.search({ query: 'FORECAST' }).entries.map((e) => e.id)).toEqual(['io.x/weather']);
    expect(store.search({ query: 'io.x/weath' }).entries.map((e) => e.id)).toEqual(['io.x/weather']);
    expect(store.search({ query: '%' }).entries.map((e) => e.id)).toEqual(['io.x/pct']);
    expect(store.search({ query: '_' }).entries.map((e) => e.id)).toEqual(['io.x/under_score']);
    expect(store.search({ query: 'nothing like it' })).toEqual({ entries: [], total: 0 });
    db.close();
  });

  it('caps the page size and ignores a negative offset', () => {
    const db = fresh();
    const store = new CatalogueStore({ db });
    store.apply(changes(Array.from({ length: 150 }, (_, n) => community(`io.x/s${n}`, `Server ${n}`))), 'full');
    expect(store.search({ limit: 10_000 }).entries.length).toBe(CATALOGUE_PAGE_MAX);
    expect(store.search({ limit: 0 }).entries.length).toBe(1);
    expect(store.search({ offset: -5, limit: 1 }).entries[0]).toEqual(VETTED[0]);
    db.close();
  });

  it('never stores a vetted address as a community entry', () => {
    const db = fresh();
    const store = new CatalogueStore({ db });
    const lookalike = { ...community('io.x/notion', 'Notion'), url: 'https://mcp.notion.com/mcp' };
    store.apply(changes([lookalike, VETTED[0] as CatalogueEntry]), 'full');
    expect(store.status().count).toBe(0);
    expect(store.get('io.x/notion')).toBeNull();
    expect(store.get('com.notion/mcp')).toEqual(VETTED.find((e) => e.id === 'com.notion/mcp'));
    db.close();
  });

  it('replaces everything on a complete full read, and keeps what it has when the read stopped early', () => {
    const clock = new Clock(Date.parse('2026-12-11T10:00:00Z'));
    const db = fresh();
    const store = new CatalogueStore({ db, now: clock.now });
    store.apply(changes([community('io.x/a', 'A'), community('io.x/b', 'B')]), 'full');
    store.apply(changes([community('io.x/c', 'C')], [], false), 'full');
    expect(store.status().count).toBe(3);
    expect(store.status().fullAt).toBe('2026-12-11T10:00:00.000Z');
    clock.at += 60_000;
    store.apply(changes([community('io.x/c', 'C')]), 'full');
    expect(store.status()).toEqual({ count: 1, fullAt: '2026-12-11T10:01:00.000Z', syncedAt: '2026-12-11T10:01:00.000Z' });
    db.close();
  });

  it('adds, updates and drops on an incremental read without touching the rest', () => {
    const clock = new Clock(Date.parse('2026-12-11T10:00:00Z'));
    const db = fresh();
    const store = new CatalogueStore({ db, now: clock.now });
    store.apply(changes([community('io.x/a', 'A'), community('io.x/b', 'B')]), 'full');
    clock.at += 3_600_000;
    store.apply(changes([{ ...community('io.x/a', 'A renamed'), description: 'new' }, community('io.x/d', 'D')], ['io.x/b', 'io.x/never']), 'incremental');
    expect(store.search({ offset: VETTED.length }).entries.map((e) => e.title)).toEqual(['A renamed', 'D']);
    expect(store.status()).toEqual({ count: 2, fullAt: '2026-12-11T10:00:00.000Z', syncedAt: '2026-12-11T11:00:00.000Z' });
    db.close();
  });

  it('rolls back a write that fails part way', () => {
    const db = fresh();
    const store = new CatalogueStore({ db });
    store.apply(changes([community('io.x/a', 'A')]), 'full');
    const bad = { ...community('io.x/bad', 'Bad'), url: 'http://bad.example.com/mcp' };
    expect(() => store.apply(changes([community('io.x/b', 'B'), bad]), 'full')).toThrow();
    expect(store.search({ offset: VETTED.length }).entries.map((e) => e.id)).toEqual(['io.x/a']);
    db.close();
  });

  it('plans a full read first and weekly, and an incremental one with an hour of overlap between', () => {
    const clock = new Clock(Date.parse('2026-12-11T10:00:00Z'));
    const db = fresh();
    const store = new CatalogueStore({ db, now: clock.now });
    expect(store.syncMode()).toEqual({ mode: 'full' });
    store.apply(changes([]), 'full');
    clock.at += 2 * 3_600_000;
    expect(store.syncMode()).toEqual({ mode: 'incremental', updatedSince: '2026-12-11T09:00:00.000Z' });
    clock.at = Date.parse('2026-12-18T10:00:00Z');
    expect(store.syncMode()).toEqual({ mode: 'full' });
    db.close();
  });
});

describe('CatalogueStore.sync against a registry', () => {
  let server: Server | null = null;
  afterEach(async () => {
    await new Promise<void>((resolve) => (server ? server.close(() => resolve()) : resolve()));
    server = null;
  });

  async function serve(handler: (url: URL) => unknown): Promise<{ base: string; seen: URL[] }> {
    const seen: URL[] = [];
    server = createServer((req, res) => {
      const url = new URL(req.url ?? '/', 'http://127.0.0.1');
      seen.push(url);
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify(handler(url)));
    });
    await new Promise<void>((resolve) => server?.listen(0, '127.0.0.1', resolve));
    const { port } = server.address() as AddressInfo;
    return { base: `http://127.0.0.1:${port}`, seen };
  }

  const weather = item({ name: 'io.x/weather', title: 'Weather', remotes: [{ type: 'streamable-http', url: 'https://weather.example.com/mcp' }] });

  it('reads everything first, then only what changed since the last sync', async () => {
    const clock = new Clock(Date.parse('2026-12-11T10:00:00Z'));
    const { base, seen } = await serve((url) =>
      url.searchParams.has('updated_since')
        ? { servers: [item({ name: 'io.x/weather', remotes: [] }, { status: 'deleted' })], metadata: {} }
        : { servers: [weather], metadata: {} },
    );
    const db = fresh();
    const store = new CatalogueStore({ db, now: clock.now });
    const client = new RegistryClient({ baseUrl: base });
    expect((await store.sync(client)).count).toBe(1);
    expect(seen[0]?.searchParams.has('updated_since')).toBe(false);
    clock.at += 3 * 3_600_000;
    expect((await store.sync(client)).count).toBe(0);
    expect(seen[1]?.searchParams.get('updated_since')).toBe('2026-12-11T09:00:00.000Z');
    expect(seen[1]?.searchParams.get('version')).toBe('latest');
    db.close();
  });

  it('leaves the kept copy alone when the registry fails', async () => {
    const db = fresh();
    const store = new CatalogueStore({ db });
    store.apply(changes([community('io.x/a', 'A')]), 'full');
    const { base } = await serve(() => ({ nope: true }));
    await expect(store.sync(new RegistryClient({ baseUrl: base }))).rejects.toMatchObject({ code: 'BAD_RESPONSE' });
    expect(store.status().count).toBe(1);
    db.close();
  });
});
