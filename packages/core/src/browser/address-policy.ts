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

/**
 * P12-E2: the person's or their company's network rules for bots. A site on `deny` (or under it)
 * is refused; when `allow` has any site, every other site is refused too. They only narrow where a
 * bot may go: the https and public-host rules above still hold for an allowed site.
 */
export interface BotNetworkRules {
  readonly allow: readonly string[];
  readonly deny: readonly string[];
}

export const NO_NETWORK_RULES: BotNetworkRules = Object.freeze({ allow: [], deny: [] });
export const NETWORK_RULES_MAX = 200;
const RULE_HOST = /^(?=.{1,253}$)([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/;

let networkRules: BotNetworkRules = NO_NETWORK_RULES;

/** A site as a rule keeps it: a host name in small letters, or null when it is not one. */
export function networkRuleHost(raw: string): string | null {
  let host = raw.trim().toLowerCase();
  if (host.includes('://')) {
    try {
      host = new URL(host).hostname;
    } catch {
      return null;
    }
  }
  host = host.replace(/^\*\./, '').replace(/\.$/, '');
  return RULE_HOST.test(host) ? host : null;
}

/** Set the rules every later check uses (main, at start and on change). Bad entries are dropped. */
export function setBotNetworkRules(rules: BotNetworkRules): BotNetworkRules {
  const clean = (list: readonly string[]) =>
    [...new Set(list.map(networkRuleHost).filter((h): h is string => h !== null))].slice(0, NETWORK_RULES_MAX);
  networkRules = Object.freeze({ allow: clean(rules.allow), deny: clean(rules.deny) });
  return networkRules;
}

export function botNetworkRules(): BotNetworkRules {
  return networkRules;
}

const under = (host: string, site: string): boolean => host === site || host.endsWith(`.${site}`);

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
  if (isIP(host) !== 0) {
    if (!isPublicAddress(host)) return 'points to a private address';
    return networkRules.allow.length > 0 ? 'is not on the allowed sites in your network rules' : null;
  }
  if (LOCAL_NAME.test(host) || !host.includes('.')) return 'is not a public address';
  return networkProblem(host.toLowerCase());
}

function networkProblem(host: string): string | null {
  const { allow, deny } = networkRules;
  if (deny.some((site) => under(host, site))) return 'is on the blocked sites in your network rules';
  if (allow.length > 0 && !allow.some((site) => under(host, site))) return 'is not on the allowed sites in your network rules';
  return null;
}

export function botMayOpen(raw: string): boolean {
  return botAddressProblem(raw) === null;
}
