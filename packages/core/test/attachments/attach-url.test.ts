import { describe, expect, it } from 'vitest';
import { githubRepoOf, readAttachUrl } from '../../src/index.js';

const publicLookup = async () => ['93.184.216.34'];
const privateLookup = async () => ['10.0.0.5'];

type Answer = { status?: number; type?: string; body?: string; location?: string };
function fetcher(pages: Record<string, Answer>, seen: string[] = []) {
  return async (url: string, init: RequestInit) => {
    seen.push(`${init.method ?? 'GET'} ${url}`);
    const a = pages[url];
    if (!a) return new Response('nope', { status: 404 });
    const headers = new Headers();
    if (a.type) headers.set('content-type', a.type);
    if (a.location) headers.set('location', a.location);
    return new Response(a.body ?? '', { status: a.status ?? 200, headers });
  };
}

describe('readAttachUrl (composer audit)', () => {
  it('reads a public html page as its words, with the address on top', async () => {
    const read = await readAttachUrl('https://example.com/news/', {
      lookup: publicLookup,
      fetch: fetcher({ 'https://example.com/news/': { type: 'text/html; charset=utf-8', body: '<html><script>x()</script><h1>Big   news</h1><p>Rain &amp; wind</p></html>' } }),
    });
    expect(read).toEqual({ ok: true, kind: 'page', name: 'example.com/news', text: 'Address: https://example.com/news/\n\nBig news Rain & wind' });
  });

  it('reads plain text and json as they are', async () => {
    const read = await readAttachUrl('https://example.com/a.json', {
      lookup: publicLookup,
      fetch: fetcher({ 'https://example.com/a.json': { type: 'application/json', body: '{"a":1}' } }),
    });
    expect(read.ok && read.text).toBe('Address: https://example.com/a.json\n\n{"a":1}');
  });

  it('refuses http, a user name, a private host and a redirect to one, before anything private is read', async () => {
    const seen: string[] = [];
    expect(await readAttachUrl('http://example.com', { lookup: publicLookup, fetch: fetcher({}, seen) })).toEqual({ ok: false, reason: 'not_public' });
    expect(await readAttachUrl('https://me:pw@example.com', { lookup: publicLookup, fetch: fetcher({}, seen) })).toEqual({ ok: false, reason: 'not_public' });
    expect(await readAttachUrl('https://intranet.corp', { lookup: privateLookup, fetch: fetcher({}, seen) })).toEqual({ ok: false, reason: 'not_public' });
    expect(await readAttachUrl('https://127.0.0.1/', { lookup: publicLookup, fetch: fetcher({}, seen) })).toEqual({ ok: false, reason: 'not_public' });
    expect(await readAttachUrl('not an address', { lookup: publicLookup, fetch: fetcher({}, seen) })).toEqual({ ok: false, reason: 'not_public' });
    expect(seen).toEqual([]);
    const hop = await readAttachUrl('https://example.com/go', {
      lookup: async (host) => (host === 'example.com' ? ['93.184.216.34'] : ['192.168.1.1']),
      fetch: fetcher({ 'https://example.com/go': { status: 302, location: 'https://router.example.net/' } }, seen),
    });
    expect(hop).toEqual({ ok: false, reason: 'not_public' });
    expect(seen).toEqual(['GET https://example.com/go']);
  });

  it('says a page that does not answer 200, or is not text, could not be read', async () => {
    const pages = { 'https://example.com/gone': { status: 404 }, 'https://example.com/song.mp3': { type: 'audio/mpeg', body: 'ID3' } };
    expect(await readAttachUrl('https://example.com/gone', { lookup: publicLookup, fetch: fetcher(pages) })).toEqual({ ok: false, reason: 'unreachable' });
    expect(await readAttachUrl('https://example.com/song.mp3', { lookup: publicLookup, fetch: fetcher(pages) })).toEqual({ ok: false, reason: 'not_text' });
    const broken = async () => {
      throw new TypeError('fetch failed');
    };
    expect(await readAttachUrl('https://example.com/', { lookup: publicLookup, fetch: broken })).toEqual({ ok: false, reason: 'unreachable' });
  });

  it('knows a GitHub repository address, and nothing else on GitHub', () => {
    expect(githubRepoOf(new URL('https://github.com/ashayyan/majarra'))).toEqual({ owner: 'ashayyan', repo: 'majarra' });
    expect(githubRepoOf(new URL('https://github.com/a/b.git'))).toEqual({ owner: 'a', repo: 'b' });
    expect(githubRepoOf(new URL('https://github.com/a/b/tree/main/src'))).toEqual({ owner: 'a', repo: 'b' });
    expect(githubRepoOf(new URL('https://github.com/a'))).toBeNull();
    expect(githubRepoOf(new URL('https://github.com/settings/profile'))).toBeNull();
    expect(githubRepoOf(new URL('https://gitlab.com/a/b'))).toBeNull();
  });

  it('reads a GitHub repository as its file list and README through the public API, never a clone', async () => {
    const api = 'https://api.github.com/repos/a/tool';
    const seen: string[] = [];
    const read = await readAttachUrl('https://github.com/a/tool', {
      lookup: publicLookup,
      fetch: fetcher(
        {
          [api]: { type: 'application/json', body: JSON.stringify({ full_name: 'a/tool', default_branch: 'main', description: 'A tool' }) },
          [`${api}/git/trees/main?recursive=1`]: {
            type: 'application/json',
            body: JSON.stringify({ truncated: false, tree: [{ path: 'src', type: 'tree' }, { path: 'src/index.ts', type: 'blob', size: 2048 }, { path: 'README.md', type: 'blob', size: 30 }] }),
          },
          [`${api}/readme`]: { type: 'application/json', body: JSON.stringify({ encoding: 'base64', content: Buffer.from('# Tool\nUse it').toString('base64') }) },
        },
        seen,
      ),
    });
    expect(read.ok && read.kind).toBe('repo');
    expect(read.ok && read.name).toBe('github.com/a/tool');
    const text = read.ok ? read.text : '';
    expect(text).toContain('Repository: a/tool (branch main)');
    expect(text).toContain('Description: A tool');
    expect(text).toContain('- src/index.ts (2 KB)');
    expect(text).not.toContain('- src (');
    expect(text).toContain('README:\n# Tool\nUse it');
    expect(seen.every((s) => s.startsWith('GET https://api.github.com/'))).toBe(true);
  });

  it('a GitHub repository that is not there is unreachable', async () => {
    expect(await readAttachUrl('https://github.com/a/none', { lookup: publicLookup, fetch: fetcher({}) })).toEqual({ ok: false, reason: 'unreachable' });
  });
});
