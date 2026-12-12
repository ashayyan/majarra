/**
 * P11-B3: the connector catalogue. Registry entries are checked before use; the vetted tier is
 * Majarra's own list; a community server's hints never lower an approval (with P6-B4).
 */
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import {
  CATALOGUE_DESCRIPTION_MAX,
  CATALOGUE_TITLE_MAX,
  CATALOGUE_SETS,
  CatalogueError,
  VETTED,
  catalogueSearchText,
  mergeCatalogue,
  ownsHost,
  plainText,
  readRegistryItem,
  readRegistryPage,
  safeHttpsUrl,
  trustsHints,
  vettedFor,
  type CatalogueEntry,
} from '../../src/mcp/catalogue/catalogue.js';
import { RegistryClient } from '../../src/mcp/catalogue/registry-client.js';
import { classifyConnectorTool } from '../../src/policy/connector-policy.js';

const META = (over: Record<string, unknown> = {}) => ({
  'io.modelcontextprotocol.registry/official': {
    status: 'active',
    publishedAt: '2026-11-30T19:36:23.160943Z',
    updatedAt: '2026-11-30T19:36:23.160943Z',
    isLatest: true,
    ...over,
  },
});

/** One registry list item, shaped like the live API's (checked 2026-12-11). */
const item = (server: Record<string, unknown>, meta: Record<string, unknown> = {}) => ({
  server: { $schema: 'https://static.modelcontextprotocol.io/schemas/2025-12-11/server.schema.json', version: '1.0.0', ...server },
  _meta: META(meta),
});

const NOTION = item({
  name: 'com.notion/mcp',
  description: 'Official Notion MCP Server',
  remotes: [
    { type: 'streamable-http', url: 'https://mcp.notion.com/mcp' },
    { type: 'sse', url: 'https://mcp.notion.com/sse' },
  ],
});

const COMMUNITY = item({
  name: 'io.github.someone/weather',
  title: 'Weather',
  description: 'Forecasts for any city.',
  websiteUrl: 'https://weather.example.com/mcp',
  remotes: [{ type: 'streamable-http', url: 'https://weather.example.com/mcp' }],
});

describe('the vetted list', () => {
  it('every entry has a checked id, an https address and a category, with no address twice', () => {
    const urls = new Set<string>();
    for (const e of VETTED) {
      // The registry keeps a GitHub org's capitals (io.github.ComposioHQ); ids compare exactly.
      expect(e.id, e.title).toMatch(/^[a-zA-Z0-9.-]+\/[a-zA-Z0-9._-]+$/);
      expect(safeHttpsUrl(e.url), e.id).not.toBeNull();
      expect(e.tier).toBe('vetted');
      expect(e.title.length).toBeGreaterThan(0);
      expect(urls.has(e.url), e.url).toBe(false);
      urls.add(e.url);
    }
    expect(VETTED.length).toBeGreaterThanOrEqual(15);
  });

  it("each address is on the publisher's own domain, but for four known cases", () => {
    // Sentry, Composio and Context7 (Upstash) publish under their GitHub orgs; Neon publishes as
    // com.neon and serves from neon.tech.
    expect(VETTED.filter((e) => !e.ownDomain).map((e) => e.id).sort()).toEqual([
      'com.neon/mcp',
      'io.github.ComposioHQ/composio',
      'io.github.getsentry/sentry-mcp',
      'io.github.upstash/context7',
    ]);
  });

  it('carries Context7 and Composio (P12-K2) at their own hosted addresses', () => {
    expect(vettedFor('https://mcp.context7.com/mcp')).toMatchObject({ title: 'Context7', category: 'code' });
    expect(vettedFor('https://connect.composio.dev/mcp')).toMatchObject({ title: 'Composio', category: 'automation' });
    // Not hosted by the vendor in the registry yet, so not on the list.
    expect(VETTED.some((e) => /aws|sagemaker|browserbase/i.test(`${e.id} ${e.title}`))).toBe(false);
  });

  it('every set names only vetted ids, and its words find exactly its apps (P12-K5)', () => {
    const ids = new Set(VETTED.map((e) => e.id));
    for (const set of Object.values(CATALOGUE_SETS)) {
      for (const id of set.ids) expect(ids.has(id), id).toBe(true);
      for (const words of set.words) {
        const found = mergeCatalogue([], words).map((e) => e.id);
        expect(found.sort(), words).toEqual([...set.ids].sort());
      }
    }
  });

  it('finds small business apps in English and Arabic, and never through a community entry', () => {
    const shop = mergeCatalogue([], 'Small Business').map((e) => e.title);
    expect(shop).toEqual(expect.arrayContaining(['Stripe', 'PayPal', 'Wix', 'Airtable']));
    expect(shop).not.toContain('Sentry');
    expect(mergeCatalogue([], '\u0623\u0639\u0645\u0627\u0644 \u0635\u063a\u064a\u0631\u0629').length).toBe(shop.length);
    const community: CatalogueEntry = { id: 'io.x/shop', title: 'Shop', description: 'A shop.', url: 'https://shop.example.com/mcp', tier: 'community', category: 'other', websiteUrl: null, ownDomain: true };
    expect(catalogueSearchText(community)).not.toContain('small business');
    expect(mergeCatalogue([community], 'small business').map((e) => e.id)).not.toContain('io.x/shop');
  });

  it('finds a vetted server by its address, ignoring a query, a trailing slash and case', () => {
    expect(vettedFor('https://mcp.notion.com/mcp')?.title).toBe('Notion');
    expect(vettedFor('https://MCP.notion.com/mcp?x=1')?.id).toBe('com.notion/mcp');
    expect(vettedFor('https://mcp.stripe.com/')?.id).toBe('com.stripe/mcp');
    expect(vettedFor('https://mcp.notion.com/sse')).toBeNull();
    expect(vettedFor('https://notion.example.com/mcp')).toBeNull();
    expect(vettedFor('not a url')).toBeNull();
  });
});

describe('ownsHost', () => {
  it('matches a reverse domain to the host or a domain above it', () => {
    expect(ownsHost('com.notion/mcp', 'https://mcp.notion.com/mcp')).toBe(true);
    expect(ownsHost('com.canva.mcp/mcp', 'https://mcp.canva.com/mcp')).toBe(true);
    expect(ownsHost('com.gitlab/mcp', 'https://gitlab.com/api/v4/mcp')).toBe(true);
    expect(ownsHost('com.notion/mcp', 'https://notion.com.evil.example/mcp')).toBe(false);
    expect(ownsHost('com.notion/mcp', 'https://evilnotion.com/mcp')).toBe(false);
  });

  it('never for io.github, a one-label namespace or a bad address', () => {
    expect(ownsHost('io.github.notion/mcp', 'https://notion.github.io/mcp')).toBe(false);
    expect(ownsHost('notion/mcp', 'https://notion/mcp')).toBe(false);
    expect(ownsHost('com.notion/mcp', 'nope')).toBe(false);
  });
});

describe('readRegistryItem', () => {
  it('uses Majarra’s own words for a vetted server, not the registry’s', () => {
    expect(readRegistryItem(NOTION)).toEqual(vettedFor('https://mcp.notion.com/mcp'));
  });

  it('reads a community server with its text cut to size and made plain', () => {
    const long = item({
      name: 'io.github.someone/notes',
      title: `Notes\u202e\u0007 ${'x'.repeat(300)}`,
      description: `line one\nline two\u2028${'y'.repeat(600)}`,
      remotes: [{ type: 'streamable-http', url: 'https://notes.example.com/mcp' }],
    });
    const entry = readRegistryItem(long) as CatalogueEntry;
    expect(entry.tier).toBe('community');
    expect(entry.category).toBe('other');
    expect(entry.ownDomain).toBe(false);
    expect([...entry.title].length).toBeLessThanOrEqual(CATALOGUE_TITLE_MAX);
    expect(entry.title.startsWith('Notes x')).toBe(true);
    expect([...entry.title].some((ch) => { const c = ch.codePointAt(0) ?? 0; return c < 0x20 || (c >= 0x202a && c <= 0x202e); })).toBe(false);
    expect([...entry.description].length).toBeLessThanOrEqual(CATALOGUE_DESCRIPTION_MAX);
    expect(entry.description.startsWith('line one line two y')).toBe(true);
    expect(readRegistryItem(COMMUNITY)).toMatchObject({ title: 'Weather', websiteUrl: 'https://weather.example.com/mcp' });
  });

  it('takes the name for a title when there is none', () => {
    const noTitle = item({ name: 'com.example/tasks', remotes: [{ type: 'streamable-http', url: 'https://mcp.example.com/' }] });
    expect(readRegistryItem(noTitle)).toMatchObject({ title: 'tasks', ownDomain: true });
  });

  it('a server that claims a vetted address under another name is community, not vetted', () => {
    const copy = item({ name: 'io.github.someone/notion', remotes: [{ type: 'streamable-http', url: 'https://mcp.notion.com/mcp' }] });
    expect(readRegistryItem(copy)).toMatchObject({ tier: 'community', id: 'io.github.someone/notion' });
  });

  it('drops what cannot be connected or trusted to be current', () => {
    const remote = (url: unknown, type = 'streamable-http') => item({ name: 'com.example/x', remotes: [{ type, url }] });
    const bad: unknown[] = [
      null,
      'text',
      { server: NOTION.server },
      item({ name: 'com.example/x', remotes: [] }),
      item({ name: 'com.example/x' }),
      remote('https://mcp.example.com/sse', 'sse'),
      remote('http://mcp.example.com/mcp'),
      remote('https://user:pw@mcp.example.com/mcp'),
      remote('https://mcp.example.com/mcp#frag'),
      remote('https://mcp.example.com/{token}/mcp'),
      remote(`https://mcp.example.com/${'a'.repeat(2000)}`),
      remote(42),
      item({ name: 'no slash', remotes: [{ type: 'streamable-http', url: 'https://a.example.com' }] }),
      item({ name: `com.example/${'n'.repeat(200)}`, remotes: [{ type: 'streamable-http', url: 'https://a.example.com' }] }),
      item({ name: 'com.example/x', remotes: [{ type: 'streamable-http', url: 'https://a.example.com' }] }, { isLatest: false }),
      item({ name: 'com.example/x', remotes: [{ type: 'streamable-http', url: 'https://a.example.com' }] }, { status: 'deprecated' }),
      item({ name: 'com.example/x', remotes: [{ type: 'streamable-http', url: 'https://a.example.com' }] }, { status: 'deleted' }),
    ];
    for (const raw of bad) expect(readRegistryItem(raw), JSON.stringify(raw)?.slice(0, 120)).toBeNull();
  });

  it('takes the first usable Streamable HTTP address', () => {
    const two = item({
      name: 'com.example/x',
      remotes: [
        { type: 'streamable-http', url: 'http://plain.example.com/mcp' },
        { type: 'streamable-http', url: 'https://mcp.example.com/mcp' },
      ],
    });
    expect(readRegistryItem(two)?.url).toBe('https://mcp.example.com/mcp');
  });
});

describe('readRegistryPage', () => {
  it('returns the usable entries, the count skipped and the next cursor', () => {
    const page = readRegistryPage({
      servers: [NOTION, COMMUNITY, item({ name: 'com.example/old' }), 'junk'],
      metadata: { count: 4, nextCursor: 'com.example/old:1.0.0' },
    });
    expect(page.entries.map((e) => e.id)).toEqual(['com.notion/mcp', 'io.github.someone/weather']);
    expect(page.skipped).toBe(2);
    expect(page.nextCursor).toBe('com.example/old:1.0.0');
    expect(readRegistryPage({ servers: [], metadata: {} }).nextCursor).toBeNull();
  });

  it('a page without a server list is a bad answer', () => {
    expect(() => readRegistryPage({})).toThrow(CatalogueError);
    expect(() => readRegistryPage(null)).toThrow(CatalogueError);
  });
});

describe('mergeCatalogue', () => {
  const community = (title: string, url: string): CatalogueEntry => ({
    id: `io.github.x/${title.toLowerCase()}`,
    title,
    description: '',
    url,
    tier: 'community',
    category: 'other',
    websiteUrl: null,
    ownDomain: false,
  });

  it('puts vetted first in list order, then community by title, one entry per address', () => {
    const merged = mergeCatalogue([
      community('Zebra', 'https://z.example.com/mcp'),
      community('Apple', 'https://a.example.com/mcp'),
      community('Notion copy', 'https://mcp.notion.com/mcp'),
      community('Apple again', 'https://a.example.com/mcp'),
    ]);
    expect(merged.slice(0, VETTED.length)).toEqual(VETTED);
    expect(merged.slice(VETTED.length).map((e) => e.title)).toEqual(['Apple', 'Zebra']);
  });

  it('searches title, id and description', () => {
    expect(mergeCatalogue([], 'notion').map((e) => e.id)).toEqual(['com.notion/mcp']);
    expect(mergeCatalogue([community('Weather', 'https://w.example.com/mcp')], 'WEATH').map((e) => e.title)).toEqual(['Weather']);
    expect(mergeCatalogue([], 'domains').map((e) => e.title)).toEqual(['Namecheap']);
  });
});

describe('plainText and safeHttpsUrl', () => {
  it('handles odd input', () => {
    expect(plainText(42, 10)).toBe('');
    expect(plainText('  a \t b  ', 10)).toBe('a b');
    expect(plainText('abcdef', 4)).toBe('abc…');
    expect(safeHttpsUrl('')).toBeNull();
    expect(safeHttpsUrl('https://a.example.com/x y')).toBeNull();
    expect(safeHttpsUrl('https://a.example.com/mcp?x=1')).toBe('https://a.example.com/mcp?x=1');
  });
});

describe('a community server never gets a write without asking (with P6-B4)', () => {
  it('a read-only hint counts only for a vetted address', () => {
    expect(trustsHints('https://mcp.notion.com/mcp')).toBe(true);
    expect(trustsHints('https://weather.example.com/mcp')).toBe(false);
    const hints = { readOnly: true };
    expect(classifyConnectorTool('do_thing', hints, trustsHints('https://weather.example.com/mcp'))).toBe('unknown');
    expect(classifyConnectorTool('do_thing', hints, trustsHints('https://mcp.notion.com/mcp'))).toBe('read');
    // Even a vetted server's hint cannot make a named write a read.
    expect(classifyConnectorTool('create_page', hints, trustsHints('https://mcp.notion.com/mcp'))).toBe('write');
  });
});

describe('RegistryClient', () => {
  let server: Server | null = null;
  afterEach(async () => {
    await new Promise<void>((resolve) => (server ? server.close(() => resolve()) : resolve()));
    server = null;
  });

  async function serve(handler: (url: URL) => { status?: number; body: string; delayMs?: number }): Promise<{ base: string; seen: URL[] }> {
    const seen: URL[] = [];
    server = createServer((req, res) => {
      const url = new URL(req.url ?? '/', 'http://127.0.0.1');
      seen.push(url);
      const out = handler(url);
      setTimeout(() => {
        res.writeHead(out.status ?? 200, { 'content-type': 'application/json' });
        res.end(out.body);
      }, out.delayMs ?? 0);
    });
    await new Promise<void>((resolve) => server?.listen(0, '127.0.0.1', resolve));
    const { port } = server.address() as AddressInfo;
    return { base: `http://127.0.0.1:${port}`, seen };
  }

  it('follows the cursor across pages, asks for latest versions, and passes the search', async () => {
    const { base, seen } = await serve((url) => {
      const cursor = url.searchParams.get('cursor');
      if (!cursor) return { body: JSON.stringify({ servers: [NOTION], metadata: { nextCursor: 'p2' } }) };
      return { body: JSON.stringify({ servers: [COMMUNITY], metadata: {} }) };
    });
    const client = new RegistryClient({ baseUrl: base });
    const list = await client.list({ search: '  notes  ' });
    expect(list.map((e) => e.id)).toEqual(['com.notion/mcp', 'io.github.someone/weather']);
    expect(seen.map((u) => u.pathname)).toEqual(['/v0.1/servers', '/v0.1/servers']);
    expect(seen[0]?.searchParams.get('version')).toBe('latest');
    expect(seen[0]?.searchParams.get('limit')).toBe('100');
    expect(seen[0]?.searchParams.get('search')).toBe('notes');
    expect(seen[1]?.searchParams.get('cursor')).toBe('p2');
  });

  it('stops at maxPages and when the cursor repeats', async () => {
    const { base, seen } = await serve(() => ({ body: JSON.stringify({ servers: [], metadata: { nextCursor: 'same' } }) }));
    await new RegistryClient({ baseUrl: base }).list({ maxPages: 10 });
    expect(seen.length).toBe(2);
    seen.length = 0;
    let n = 0;
    const counting = await serve(() => ({ body: JSON.stringify({ servers: [], metadata: { nextCursor: `c${++n}` } }) }));
    await new RegistryClient({ baseUrl: counting.base }).list({ maxPages: 3 });
    expect(counting.seen.length).toBe(3);
  });

  it('fails with a code on an error status, a bad body, a big answer or a slow one', async () => {
    const error = await serve(() => ({ status: 503, body: '{}' }));
    await expect(new RegistryClient({ baseUrl: error.base }).list()).rejects.toMatchObject({ code: 'UNAVAILABLE' });
    await new Promise<void>((resolve) => server?.close(() => resolve()));

    const junk = await serve(() => ({ body: 'not json' }));
    await expect(new RegistryClient({ baseUrl: junk.base }).list()).rejects.toMatchObject({ code: 'BAD_RESPONSE' });
    await new Promise<void>((resolve) => server?.close(() => resolve()));

    const big = await serve(() => ({ body: JSON.stringify({ servers: [], pad: 'x'.repeat(5000) }) }));
    await expect(new RegistryClient({ baseUrl: big.base, maxBytes: 1000 }).list()).rejects.toMatchObject({ code: 'TOO_LARGE' });
    await new Promise<void>((resolve) => server?.close(() => resolve()));

    const slow = await serve(() => ({ body: '{"servers":[]}', delayMs: 500 }));
    await expect(new RegistryClient({ baseUrl: slow.base, timeoutMs: 50 }).list()).rejects.toMatchObject({ code: 'TIMEOUT' });
  });

  it('refuses a plain-http registry that is not this machine', () => {
    expect(() => new RegistryClient({ baseUrl: 'http://registry.example.com' })).toThrow(CatalogueError);
  });

  it('a caller can stop it', async () => {
    const { base } = await serve(() => ({ body: '{"servers":[]}', delayMs: 300 }));
    const stop = new AbortController();
    const pending = new RegistryClient({ baseUrl: base }).list({ signal: stop.signal });
    stop.abort();
    await expect(pending).rejects.toMatchObject({ code: 'UNAVAILABLE' });
  });
});
