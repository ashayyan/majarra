import { SITE_WARNINGS_MAX, type SiteWarning } from '@majarra/shared';

/**
 * Site warnings (P12-D3). Sites in a job's goal that often stop automated browsers are named
 * before the job starts, so the person knows a step there may come back to them. A warning
 * never stops the job and never changes what the bot may do.
 */

/**
 * Sites widely known to put automated browsers through human checks or sign-in walls. Kept short
 * and general: a site here is only warned about, never refused.
 */
export const KNOWN_STRICT_SITES: readonly string[] = Object.freeze([
  'linkedin.com',
  'instagram.com',
  'facebook.com',
  'x.com',
  'twitter.com',
  'tiktok.com',
  'ticketmaster.com',
  'craigslist.org',
  'zillow.com',
]);

/** Names people write instead of the address, for the known sites only. */
const KNOWN_NAMES: Readonly<Record<string, string>> = Object.freeze({
  linkedin: 'linkedin.com',
  instagram: 'instagram.com',
  facebook: 'facebook.com',
  twitter: 'twitter.com',
  tiktok: 'tiktok.com',
  ticketmaster: 'ticketmaster.com',
  craigslist: 'craigslist.org',
  zillow: 'zillow.com',
});

/** Most learned sites kept; the oldest is dropped first. */
export const LEARNED_SITES_MAX = 200;

/**
 * Words a "prove you are human" or blocked page shows. Read only to learn the site; the page's
 * text is never kept.
 */
const BLOCK_PATTERNS: readonly RegExp[] = [
  /\bverify (that )?you are (a )?human\b/i,
  /\bare you a robot\b/i,
  /\bconfirm you(['’]re| are) not a robot\b/i,
  /\bunusual traffic from your (computer|network)\b/i,
  /\bchecking (if the site connection is secure|your browser)\b/i,
  /\bpress (&|and) hold\b/i,
  /\bcomplete the (security check|captcha)\b/i,
  /\baccess (to this page has been )?denied\b/i,
  /\bplease enable (js|javascript) and disable any ad blocker\b/i,
];

/** True when a page's text reads like a human check or an automation block. */
export function looksBlocked(text: string): boolean {
  const head = text.slice(0, 4_000);
  return BLOCK_PATTERNS.some((p) => p.test(head));
}

/** A host as the list keeps it: lower case, no "www.", no port; null when it is not a host name. */
export function siteHost(raw: string): string | null {
  let host = raw.trim().toLowerCase();
  if (host === '') return null;
  try {
    if (/^[a-z][a-z0-9+.-]*:\/\//.test(host)) host = new URL(host).hostname;
  } catch {
    return null;
  }
  host = host.replace(/^www\./, '').replace(/\.$/, '');
  if (!/^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$/.test(host)) return null;
  if (host.length > 253 || /^[0-9.]+$/.test(host)) return null;
  return host;
}

/** The listed site that covers this host (the host itself or a parent domain), or null. */
function coveredBy(host: string, sites: Iterable<string>): string | null {
  for (const site of sites) {
    if (host === site || host.endsWith(`.${site}`)) return site;
  }
  return null;
}

/** Every host written in a goal, as an address or a bare domain, in order, once each. */
export function hostsInGoal(goal: string): string[] {
  const found: string[] = [];
  const add = (raw: string) => {
    const host = siteHost(raw);
    if (host !== null && !found.includes(host)) found.push(host);
  };
  for (const m of goal.matchAll(/https?:\/\/[^\s<>"'()]+/gi)) add(m[0]);
  for (const m of goal.matchAll(/(?<![@\w.-])(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,24}(?![\w-])/gi)) add(m[0]);
  return found;
}

/**
 * The warnings for a goal: each known or learned site it names, at most SITE_WARNINGS_MAX, known
 * ones first in the goal's order.
 */
export function siteWarningsFor(goal: string, learned: readonly string[] = []): SiteWarning[] {
  const warnings: SiteWarning[] = [];
  const seen = new Set<string>();
  const push = (host: string, reason: SiteWarning['reason']) => {
    if (seen.has(host) || warnings.length >= SITE_WARNINGS_MAX) return;
    seen.add(host);
    warnings.push({ host, reason });
  };
  const hosts = hostsInGoal(goal);
  const words = new Set((goal.toLowerCase().match(/[a-z]+/g) ?? []).filter((w) => w.length >= 5));
  for (const host of hosts) {
    const known = coveredBy(host, KNOWN_STRICT_SITES);
    if (known) push(known, 'known');
  }
  for (const [name, site] of Object.entries(KNOWN_NAMES)) {
    if (words.has(name)) push(site, 'known');
  }
  for (const host of hosts) {
    const site = coveredBy(host, learned);
    if (site && coveredBy(site, KNOWN_STRICT_SITES) === null) push(site, 'learned');
  }
  return warnings;
}

/** The learned list with one more site, newest last, without repeats, at most LEARNED_SITES_MAX. */
export function learnSite(learned: readonly string[], raw: string): string[] {
  const host = siteHost(raw);
  if (host === null || coveredBy(host, KNOWN_STRICT_SITES) !== null) return [...learned];
  const next = learned.filter((h) => h !== host);
  next.push(host);
  return next.slice(-LEARNED_SITES_MAX);
}
