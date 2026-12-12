import { isIP } from 'node:net';
import { isPublicAddress } from '../../jobs/site-check.js';

/**
 * Where an API engine may send a prompt and its key (P3-B4, P3-B5). A cloud provider: an https
 * address on a public host, with no user name in it. A local one (Ollama, LM Studio): this PC
 * only, 127.0.0.1, ::1 or localhost, http or https. Intranet and private hosts stay refused for
 * both, as everywhere else in Majarra. No query or fragment, since the paths are added to it.
 */

const LOCAL_NAME = /(^|\.)(localhost|local|internal|intranet|home\.arpa|lan)$/i;
const LOOPBACK = new Set(['127.0.0.1', '::1', 'localhost']);

export type ProviderPlace = 'cloud' | 'local';

/** Why `raw` may not be this provider's base address, or null when it may. */
export function providerUrlProblem(raw: string, place: ProviderPlace): string | null {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return 'is not an address';
  }
  if (url.username !== '' || url.password !== '') return 'has a user name in it';
  if (url.search !== '' || url.hash !== '') return 'has a query or fragment in it';
  const host = url.hostname.replace(/^\[|\]$/g, '').toLowerCase();
  if (place === 'local') {
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return 'is not an http address';
    return LOOPBACK.has(host) ? null : 'is not on this PC';
  }
  if (url.protocol !== 'https:') return 'is not an https address';
  if (isIP(host) !== 0) return isPublicAddress(host) ? null : 'points to a private address';
  if (LOCAL_NAME.test(host) || !host.includes('.')) return 'is not a public address';
  return null;
}

/** `base` + `/path`, with exactly one slash between them. */
export function providerEndpoint(base: string, path: string): string {
  return `${base.replace(/\/+$/, '')}/${path.replace(/^\/+/, '')}`;
}
