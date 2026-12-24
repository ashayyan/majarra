/**
 * P11-B6: a website job is done only when its live site answers 200 and shows what was built.
 * The address comes from a bot, so only the public internet is reached, at every redirect.
 */
import { describe, expect, it } from 'vitest';
import { EvidenceChecker } from '../../src/jobs/evidence.js';
import { planPrompt, readSignal } from '../../src/jobs/job-protocol.js';
import { fetchPublicPage, isPublicAddress, SiteCheckError, type SitePage } from '../../src/jobs/site-check.js';

const PUBLIC = '93.184.215.14';

/** Answers from a table: url → [status, body, location?]. Records every url fetched. */
function web(table: Record<string, readonly [number, string, string?]>) {
  const fetched: string[] = [];
  const fetch = (url: string, init: RequestInit): Promise<Response> => {
    fetched.push(url);
    expect(init.redirect).toBe('manual');
    const row = table[url];
    if (!row) return Promise.reject(new Error('no route'));
    const [status, body, location] = row;
    return Promise.resolve(new Response(status === 204 || status === 304 ? null : body, { status, headers: location ? { location } : {} }));
  };
  return { fetch, fetched };
}

const dns =
  (names: Record<string, readonly string[]>) =>
  (host: string): Promise<readonly string[]> =>
    names[host] ? Promise.resolve(names[host]) : Promise.reject(new Error('ENOTFOUND'));

describe('isPublicAddress', () => {
  it('refuses private, loopback, link-local, shared, test and multicast addresses', () => {
    for (const ip of ['10.1.2.3', '127.0.0.1', '169.254.169.254', '172.16.0.1', '172.31.255.255', '192.168.1.1', '100.64.0.1', '0.0.0.0', '224.0.0.1', '::1', '::', 'fe80::1', 'fd00::1', '::ffff:127.0.0.1', '[::1]', 'example.com']) {
      expect(isPublicAddress(ip), ip).toBe(false);
    }
  });
  it('refuses the IPv6 forms that carry another address, and the old site-local ones', () => {
    for (const ip of ['::ffff:7f00:1', '::7f00:1', '::127.0.0.1', '64:ff9b::7f00:1', '64:ff9b:1::7f00:1', '2002:7f00:1::', '2001::1', 'fec0::1']) expect(isPublicAddress(ip), ip).toBe(false);
  });
  it('allows public ones', () => {
    for (const ip of [PUBLIC, '8.8.8.8', '172.32.0.1', '2606:4700::1111', '2001:4860:4860::8888', '::ffff:8.8.8.8']) expect(isPublicAddress(ip), ip).toBe(true);
  });
});

describe('fetchPublicPage', () => {
  it('reads a public https page', async () => {
    const w = web({ 'https://site.example/': [200, '<h1>Hi</h1>'] });
    const page = await fetchPublicPage('https://site.example/', { fetch: w.fetch, lookup: dns({ 'site.example': [PUBLIC] }) });
    expect(page).toEqual({ status: 200, text: '<h1>Hi</h1>', contentType: 'text/plain;charset=utf-8', finalUrl: 'https://site.example/' });
  });

  it('refuses http, a user name, local names and private addresses before sending anything', async () => {
    const w = web({});
    const lookup = dns({ 'inside.example': ['10.0.0.5'], 'mixed.example': [PUBLIC, '127.0.0.1'] });
    const cases: [string, string][] = [
      ['http://site.example/', 'is not an https address'],
      ['https://me:pw@site.example/', 'has a user name in it'],
      ['https://localhost/', 'is not a public address'],
      ['https://router.lan/', 'is not a public address'],
      ['https://intranet/', 'is not a public address'],
      ['https://localhost./', 'is not a public address'],
      ['https://metadata.google.internal./', 'is not a public address'],
      ['https://127.0.0.1/', 'points to a private address'],
      ['https://[::1]/', 'points to a private address'],
      ['https://169.254.169.254/latest/', 'points to a private address'],
      ['https://inside.example/', 'points to a private address'],
      ['https://mixed.example/', 'points to a private address'],
      ['https://nowhere.example/', 'has a name that does not resolve'],
      ['not a url', 'is not an address'],
    ];
    for (const [url, message] of cases) {
      await expect(fetchPublicPage(url, { fetch: w.fetch, lookup }), url).rejects.toThrow(new SiteCheckError(message));
    }
    expect(w.fetched).toEqual([]);
  });

  it('follows redirects by hand and checks every hop', async () => {
    const lookup = dns({ 'a.example': [PUBLIC], 'b.example': [PUBLIC], 'evil.example': ['192.168.0.10'] });
    const ok = web({ 'https://a.example/': [301, '', 'https://b.example/home'], 'https://b.example/home': [200, 'home'] });
    expect(await fetchPublicPage('https://a.example/', { fetch: ok.fetch, lookup })).toMatchObject({ status: 200, finalUrl: 'https://b.example/home' });
    const bad = web({ 'https://a.example/': [302, '', 'https://evil.example/admin'] });
    await expect(fetchPublicPage('https://a.example/', { fetch: bad.fetch, lookup })).rejects.toThrow('points to a private address');
    expect(bad.fetched).toEqual(['https://a.example/']);
    const down = web({ 'https://a.example/': [302, '', 'http://b.example/'] });
    await expect(fetchPublicPage('https://a.example/', { fetch: down.fetch, lookup })).rejects.toThrow('is not an https address');
    const loop = web({ 'https://a.example/': [302, '', '/'] });
    await expect(fetchPublicPage('https://a.example/', { fetch: loop.fetch, lookup, maxRedirects: 3 })).rejects.toThrow('redirected too many times');
    expect(loop.fetched).toHaveLength(4);
  });

  it('hands on the addresses it checked, so the name is never looked up again', async () => {
    const seen: (readonly string[])[] = [];
    let asked = 0;
    const lookup = (host: string) => Promise.resolve((asked += 1) === 1 || host === 'b.example' ? [PUBLIC, '2606:4700::1111'] : ['127.0.0.1']);
    const fetch = (url: string, _init: RequestInit, addresses: readonly string[]) => {
      seen.push(addresses);
      return Promise.resolve(url === 'https://b.example/' ? new Response('end') : new Response(null, { status: 302, headers: { location: url === 'https://a.example/' ? 'https://8.8.8.8/' : 'https://b.example/' } }));
    };
    expect((await fetchPublicPage('https://a.example/', { fetch, lookup })).text).toBe('end');
    expect(seen).toEqual([[PUBLIC, '2606:4700::1111'], ['8.8.8.8'], [PUBLIC, '2606:4700::1111']]);
    expect(asked).toBe(2);
  });

  it('reads at most maxBytes of a page', async () => {
    const w = web({ 'https://a.example/': [200, 'x'.repeat(5000)] });
    const page = await fetchPublicPage('https://a.example/', { fetch: w.fetch, lookup: dns({ 'a.example': [PUBLIC] }), maxBytes: 100 });
    expect(page.text.length).toBe(100);
  });
});

describe('site evidence (P11-B6)', () => {
  const checker = (page: SitePage | Error) =>
    new EvidenceChecker({ workspaceDirs: [], site: () => (page instanceof Error ? Promise.reject(page) : Promise.resolve(page)) });
  const page = (status: number, text = ''): SitePage => ({ status, text, finalUrl: 'https://shop.example/' });

  it('passes on 200 with the expected text, across tags, case and spacing', async () => {
    const html = '<html><head><script>var x="Acme Bakery"</script></head><body><h1>Acme\n   <b>BAKERY</b></h1></body></html>';
    expect(await checker(page(200, html)).check({ kind: 'site', url: 'https://shop.example/', contains: 'acme bakery' })).toEqual({
      ok: true,
      detail: 'https://shop.example/ answered 200 and shows "acme bakery"',
    });
    expect(await checker(page(200)).check({ kind: 'site', url: 'https://shop.example/' })).toMatchObject({ ok: true });
  });

  it('fails on anything but 200, on a page without the text, and on a refused address', async () => {
    expect(await checker(page(301)).check({ kind: 'site', url: 'https://shop.example/' })).toMatchObject({
      ok: false,
      detail: 'https://shop.example/ answered 301, not 200',
    });
    expect(await checker(page(404)).check({ kind: 'site', url: 'https://shop.example/' })).toMatchObject({ ok: false });
    // A parked domain or the host's default page answers 200 too.
    expect(await checker(page(200, '<h1>This domain is for sale</h1>')).check({ kind: 'site', url: 'https://shop.example/', contains: 'Acme Bakery' })).toEqual({
      ok: false,
      detail: 'https://shop.example/ answered 200 but its page does not show "Acme Bakery"',
    });
    // Text only inside a script does not count.
    expect(await checker(page(200, '<script>"Acme Bakery"</script>')).check({ kind: 'site', url: 'https://shop.example/', contains: 'Acme Bakery' })).toMatchObject({ ok: false });
    expect(await checker(new SiteCheckError('points to a private address')).check({ kind: 'site', url: 'https://shop.example/' })).toEqual({
      ok: false,
      detail: 'https://shop.example/ points to a private address',
    });
    expect(await checker(new Error('ECONNRESET secret')).check({ kind: 'site', url: 'https://shop.example/' })).toEqual({
      ok: false,
      detail: 'https://shop.example/ did not load',
    });
  });

  it('a plan may use it with an https address only, and the plan prompt explains it', () => {
    const plan = (evidence: unknown) => `\n\`\`\`majarra-plan\n${JSON.stringify([{ title: 'Deploy', evidence }])}\n\`\`\``;
    expect(readSignal(plan({ kind: 'site', url: 'https://acme.example/', contains: 'Acme' }))).toMatchObject({ kind: 'plan' });
    expect(readSignal(plan({ kind: 'site', url: 'http://acme.example/' }))).toEqual({ kind: 'none' });
    expect(readSignal(plan({ kind: 'site', url: 'https://acme.example/', contains: '' }))).toEqual({ kind: 'none' });
    expect(readSignal(plan({ kind: 'site', url: 'https://acme.example/', contains: 'x'.repeat(201) }))).toEqual({ kind: 'none' });
    const prompt = planPrompt('Build me a bakery website', []);
    expect(prompt).toContain('{"kind": "site", "url": a live https address, "contains": text the page must show}');
    expect(prompt).toContain('deploy tools of the apps the person connected');
  });
});
