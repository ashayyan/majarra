import { lookup as dnsLookup } from 'node:dns/promises';
import { BlockList, isIP } from 'node:net';
import { fetchAt } from './fetch-at.js';

/**
 * P11-B6: the check that a website job's live site is really up. A deploy counts only when the
 * public https address answers 200, after at most a few redirects that stay on https, and (when
 * the plan says so) the page shows text from what the bot built, so a parked domain, a default
 * host page or an old version does not count.
 *
 * The address comes from a bot, so it may only reach the public internet: a host that is a
 * private, loopback or link-local address, or a name that resolves to one, is refused before
 * anything is sent, at every redirect. The page is then asked for at the addresses that were
 * checked, so a name that answers differently the next time leads nowhere new.
 */

export const SITE_REDIRECTS_MAX = 5;
/** Most of a page read to look for the expected text. */
export const SITE_BODY_MAX = 512_000;

export interface SitePage {
  readonly status: number;
  /** The page's text, cut at SITE_BODY_MAX. Untrusted: only searched, never shown to a bot. */
  readonly text: string;
  /** Where the last redirect led. */
  readonly finalUrl: string;
  /** The answer's content type, lower case, '' when it named none. */
  readonly contentType?: string;
}

/** Why a site could not be read, in short English for the job view. */
export class SiteCheckError extends Error {
  override readonly name = 'SiteCheckError';
}

export interface SiteFetchOptions {
  readonly signal?: AbortSignal;
  /** Every address a host name resolves to. Default: the system resolver. */
  readonly lookup?: (host: string) => Promise<readonly string[]>;
  /** Asks for one page at the addresses that were checked. Default: fetchAt, which connects to nothing else. */
  readonly fetch?: (url: string, init: RequestInit, addresses: readonly string[]) => Promise<Response>;
  readonly maxRedirects?: number;
  readonly maxBytes?: number;
  /** Sent as user-agent; default 'Majarra site check'. */
  readonly userAgent?: string;
  /** Sent as accept; default html first. */
  readonly accept?: string;
}

const blocked = new BlockList();
for (const [net, bits] of [
  ['0.0.0.0', 8],
  ['10.0.0.0', 8],
  ['100.64.0.0', 10],
  ['127.0.0.0', 8],
  ['169.254.0.0', 16],
  ['172.16.0.0', 12],
  ['192.0.0.0', 24],
  ['192.0.2.0', 24],
  ['192.168.0.0', 16],
  ['198.18.0.0', 15],
  ['198.51.100.0', 24],
  ['203.0.113.0', 24],
  ['224.0.0.0', 4],
  ['240.0.0.0', 4],
] as const) {
  blocked.addSubnet(net, bits, 'ipv4');
}
for (const [net, bits] of [
  // Nothing, this PC, and the old way to write an IPv4 address.
  ['::', 96],
  // An IPv4 address inside: translated (NAT64), 6to4 and Teredo.
  ['64:ff9b::', 96],
  ['64:ff9b:1::', 48],
  ['2002::', 16],
  ['2001::', 32],
  ['100::', 64],
  ['2001:db8::', 32],
  ['fc00::', 7],
  ['fe80::', 10],
  ['fec0::', 10],
  ['ff00::', 8],
] as const) {
  blocked.addSubnet(net, bits, 'ipv6');
}

/** True for an address on the public internet. Anything that is not an IP address is false. */
export function isPublicAddress(address: string): boolean {
  const bare = address.replace(/^\[|\]$/g, '');
  const mapped = /^::ffff:(\d{1,3}(?:\.\d{1,3}){3})$/i.exec(bare);
  if (mapped?.[1] !== undefined) return isPublicAddress(mapped[1]);
  const family = isIP(bare);
  if (family === 4) return !blocked.check(bare, 'ipv4');
  if (family === 6) return !blocked.check(bare, 'ipv6');
  return false;
}

/** The host an address names, without the dots a full name may end in: `example.com.` is `example.com`. */
export const hostOf = (url: URL): string => url.hostname.replace(/^\[|\]$/g, '').replace(/\.+$/, '').toLowerCase();

const LOCAL_NAME = /(^|\.)(localhost|local|internal|intranet|home\.arpa|lan)$/i;

const systemLookup = async (host: string): Promise<readonly string[]> =>
  (await dnsLookup(host, { all: true, verbatim: true })).map((a) => a.address);

/** The public addresses to ask for a page at; throws SiteCheckError when the site is not on the public internet. */
export async function publicAddresses(url: URL, lookup: (host: string) => Promise<readonly string[]> = systemLookup): Promise<readonly string[]> {
  if (url.protocol !== 'https:') throw new SiteCheckError('is not an https address');
  if (url.username !== '' || url.password !== '') throw new SiteCheckError('has a user name in it');
  const host = hostOf(url);
  if (isIP(host) !== 0) {
    if (!isPublicAddress(host)) throw new SiteCheckError('points to a private address');
    return [host];
  }
  if (LOCAL_NAME.test(host) || !host.includes('.')) throw new SiteCheckError('is not a public address');
  let addresses: readonly string[];
  try {
    addresses = await lookup(host);
  } catch {
    throw new SiteCheckError('has a name that does not resolve');
  }
  if (addresses.length === 0) throw new SiteCheckError('has a name that does not resolve');
  if (!addresses.every(isPublicAddress)) throw new SiteCheckError('points to a private address');
  return addresses;
}

/** What came of an answer's text, up to `maxBytes`. */
export async function readText(res: Response, maxBytes: number): Promise<string> {
  if (!res.body) return '';
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    while (size < maxBytes) {
      const { done, value } = await reader.read();
      if (done) break;
      chunks.push(value);
      size += value.byteLength;
    }
  } finally {
    await reader.cancel().catch(() => undefined);
  }
  return new TextDecoder().decode(Buffer.concat(chunks).subarray(0, maxBytes));
}

/** Reads a public https page, following redirects by hand so each hop is checked. */
export async function fetchPublicPage(raw: string, options: SiteFetchOptions = {}): Promise<SitePage> {
  const fetcher = options.fetch ?? fetchAt;
  const maxRedirects = options.maxRedirects ?? SITE_REDIRECTS_MAX;
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new SiteCheckError('is not an address');
  }
  for (let hop = 0; ; hop += 1) {
    const addresses = await publicAddresses(url, options.lookup);
    const init: RequestInit = {
      method: 'GET',
      redirect: 'manual',
      headers: { accept: options.accept ?? 'text/html,*/*;q=0.8', 'user-agent': options.userAgent ?? 'Majarra site check' },
      ...(options.signal && { signal: options.signal }),
    };
    const res = await fetcher(url.href, init, addresses);
    const location = res.headers.get('location');
    if (res.status >= 300 && res.status < 400 && location !== null) {
      await res.body?.cancel().catch(() => undefined);
      if (hop >= maxRedirects) throw new SiteCheckError('redirected too many times');
      try {
        url = new URL(location, url);
      } catch {
        throw new SiteCheckError('redirected to something that is not an address');
      }
      continue;
    }
    const contentType = (res.headers.get('content-type') ?? '').toLowerCase();
    return { status: res.status, text: await readText(res, options.maxBytes ?? SITE_BODY_MAX), finalUrl: url.href, contentType };
  }
}

/** Lower case with runs of white space made one space, for looking text up in a page. */
export const foldText = (s: string): string => s.toLowerCase().replace(/\s+/g, ' ').trim();

/** The page's text, with tags, scripts and styles taken out and common entities read. */
export function pageText(html: string): string {
  return html
    .replace(/<(script|style|noscript)\b[\s\S]*?<\/\1\s*>/gi, ' ')
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<[^>]*>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'");
}
