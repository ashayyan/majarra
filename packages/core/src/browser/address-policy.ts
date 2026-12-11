import { isIP } from 'node:net';
import { isPublicAddress } from '../jobs/site-check.js';

/**
 * Where the bots' browser may go (P11-B9). Checked on every navigation and redirect, before the
 * page loads, so it must answer at once: no DNS lookup here. https only, no user name in the
 * address, no private or local host. The session's request filter repeats this for every request.
 */

/** The bots' browser keeps its cookies and storage in this partition, never the app's own. */
export const BOT_PARTITION = 'persist:majarra-bots';

const LOCAL_NAME = /(^|\.)(localhost|local|internal|intranet|home\.arpa|lan)$/i;

/** Why the bot may not open this address, in a few words, or null when it may. */
export function botAddressProblem(raw: string): string | null {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return 'is not an address';
  }
  if (url.protocol !== 'https:') return 'is not an https address';
  if (url.username !== '' || url.password !== '') return 'has a user name in it';
  const host = url.hostname.replace(/^\[|\]$/g, '');
  if (isIP(host) !== 0) return isPublicAddress(host) ? null : 'points to a private address';
  if (LOCAL_NAME.test(host) || !host.includes('.')) return 'is not a public address';
  return null;
}

export function botMayOpen(raw: string): boolean {
  return botAddressProblem(raw) === null;
}
