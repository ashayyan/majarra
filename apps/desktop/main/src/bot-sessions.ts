import { BOT_SESSIONS_MAX, botSiteSchema, type BotSessionSite } from '@majarra/shared';

/**
 * P12-M1: the sign-ins the bots' own browser remembers. The bots' partition is kept on disk, so a
 * site the person signed in to once (in a takeover, or with their password manager) stays signed
 * in for later jobs. The person can see which sites, and sign the bots out of one or all of them.
 *
 * Only a site's name and its cookie count leave this file: a cookie's name or value never does.
 * The browser keeps no passwords: Chromium's password saving is not part of Electron, and the
 * bots never type one (P11-B9).
 */

/** The parts of an Electron cookie this file reads. */
export interface JarCookie {
  readonly domain?: string;
  readonly name: string;
  readonly path?: string;
}

/** The parts of the bots' Electron session this file uses. */
export interface BotSessionTarget {
  readonly cookies: {
    get(filter: Record<string, never>): Promise<JarCookie[]>;
    remove(url: string, name: string): Promise<void>;
  };
  clearStorageData(options?: { origin?: string; storages?: string[] }): Promise<void>;
}

/** What a sign-out clears for each host besides its cookies. */
const SITE_STORAGES = ['cookies', 'localstorage', 'indexdb', 'cachestorage', 'serviceworkers', 'websql', 'filesystem'];

/** Second-level labels that sit under a two-letter country ending (example.co.uk, example.com.sa). */
const SECOND_LEVEL = new Set(['co', 'com', 'net', 'org', 'gov', 'edu', 'ac', 'ne', 'or', 'go', 'sch', 'med']);

/** A cookie's host, lower case and without its leading dot, or null when it is not a plain host. */
export function cookieHost(domain: string | undefined): string | null {
  if (typeof domain !== 'string') return null;
  const host = domain.trim().toLowerCase().replace(/^\.+/, '');
  return botSiteSchema.safeParse(host).success ? host : null;
}

/** The site a host belongs to: its last two labels, or three under a country's second level. */
export function siteOf(host: string): string {
  if (/^\d+(\.\d+){3}$/.test(host)) return host;
  const labels = host.split('.');
  if (labels.length <= 2) return host;
  const last = labels[labels.length - 1] ?? '';
  const second = labels[labels.length - 2] ?? '';
  const keep = last.length === 2 && SECOND_LEVEL.has(second) ? 3 : 2;
  return labels.slice(-keep).join('.');
}

export interface BotSessions {
  list(): Promise<{ sites: BotSessionSite[] }>;
  signOut(site: string): Promise<{ removed: number }>;
  signOutAll(): Promise<{ removed: number }>;
}

export function createBotSessions(target: BotSessionTarget): BotSessions {
  const read = async (): Promise<Array<{ cookie: JarCookie; host: string; site: string }>> => {
    const cookies = await target.cookies.get({});
    const out: Array<{ cookie: JarCookie; host: string; site: string }> = [];
    for (const cookie of cookies) {
      const host = cookieHost(cookie.domain);
      if (host !== null) out.push({ cookie, host, site: siteOf(host) });
    }
    return out;
  };

  return {
    async list() {
      const counts = new Map<string, number>();
      for (const { site } of await read()) counts.set(site, (counts.get(site) ?? 0) + 1);
      const sites = [...counts.entries()]
        .map(([site, cookies]) => ({ site, cookies }))
        .sort((a, b) => a.site.localeCompare(b.site))
        .slice(0, BOT_SESSIONS_MAX);
      return { sites };
    },

    async signOut(site) {
      const wanted = botSiteSchema.parse(site);
      const mine = (await read()).filter((c) => c.site === wanted);
      const hosts = new Set<string>([wanted, `www.${wanted}`]);
      for (const { cookie, host } of mine) {
        hosts.add(host);
        const path = typeof cookie.path === 'string' && cookie.path.startsWith('/') ? cookie.path : '/';
        await target.cookies.remove(`https://${host}${path}`, cookie.name);
      }
      for (const host of hosts) await target.clearStorageData({ origin: `https://${host}`, storages: SITE_STORAGES });
      return { removed: mine.length };
    },

    async signOutAll() {
      const removed = (await read()).length;
      await target.clearStorageData();
      return { removed };
    },
  };
}

/**
 * Every bot has a browser partition of its own; the sign-ins list reads them all as one jar. A
 * sign-out removes the site from every bot's browser; signing out of everything clears them all.
 */
export function combinedSessionTarget(targets: () => readonly BotSessionTarget[]): BotSessionTarget {
  return {
    cookies: {
      async get(filter) {
        const all = await Promise.all(targets().map((t) => t.cookies.get(filter).catch((): JarCookie[] => [])));
        return all.flat();
      },
      async remove(url, name) {
        await Promise.all(targets().map((t) => t.cookies.remove(url, name).catch(() => undefined)));
      },
    },
    async clearStorageData(options) {
      await Promise.all(targets().map((t) => t.clearStorageData(options).catch(() => undefined)));
    },
  };
}
