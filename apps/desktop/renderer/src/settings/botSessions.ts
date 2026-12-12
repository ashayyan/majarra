/**
 * P12-M1: the sites the bots' browser is signed in to, over the bridge. Checked and never throws,
 * like notifications.ts. Only a site's name and cookie count ever arrive.
 */
import type { BotSessionSiteView, MajarraBridge } from '../bridge';

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null;
const SITE = /^(?=.*\.)[a-z0-9-]+(\.[a-z0-9-]+)+$/;
const SITES_MAX = 500;

export type BotSessionsResult<T> = { ok: true; value: T } | { ok: false; code: string };

export function isBotSite(v: unknown): v is string {
  return typeof v === 'string' && v.length <= 253 && SITE.test(v);
}

/** One answer: a list of { site, cookies }; an off-shape entry is dropped. */
export function readBotSessions(raw: unknown): BotSessionSiteView[] | null {
  if (!isRecord(raw) || !Array.isArray(raw.sites)) return null;
  const sites: BotSessionSiteView[] = [];
  for (const entry of raw.sites.slice(0, SITES_MAX)) {
    if (!isRecord(entry) || !isBotSite(entry.site)) continue;
    if (typeof entry.cookies !== 'number' || !Number.isInteger(entry.cookies) || entry.cookies < 1) continue;
    sites.push({ site: entry.site, cookies: entry.cookies });
  }
  return sites;
}

async function answer<T>(run: () => Promise<unknown>, read: (data: unknown) => T | null): Promise<BotSessionsResult<T>> {
  let reply: unknown;
  try {
    reply = await run();
  } catch {
    return { ok: false, code: 'UNAVAILABLE' };
  }
  if (!isRecord(reply) || typeof reply.ok !== 'boolean') return { ok: false, code: 'BAD_RESPONSE' };
  if (!reply.ok) {
    const code = isRecord(reply.error) && typeof reply.error.code === 'string' ? reply.error.code : 'BAD_RESPONSE';
    return { ok: false, code };
  }
  const value = read(reply.data);
  return value === null ? { ok: false, code: 'BAD_RESPONSE' } : { ok: true, value };
}

const readRemoved = (data: unknown): number | null =>
  isRecord(data) && typeof data.removed === 'number' && Number.isInteger(data.removed) && data.removed >= 0 ? data.removed : null;

export function listBotSessions(bridge: MajarraBridge): Promise<BotSessionsResult<BotSessionSiteView[]>> {
  if (!bridge.channels.includes('botSessions.list')) return Promise.resolve({ ok: false, code: 'NOT_IMPLEMENTED' });
  return answer(() => bridge.invoke('botSessions.list', {}), readBotSessions);
}

export function signOutBotSite(bridge: MajarraBridge, site: string): Promise<BotSessionsResult<number>> {
  if (!isBotSite(site)) return Promise.resolve({ ok: false, code: 'INVALID_PAYLOAD' });
  return answer(() => bridge.invoke('botSessions.signOut', { site }), readRemoved);
}

export function signOutAllBotSites(bridge: MajarraBridge): Promise<BotSessionsResult<number>> {
  return answer(() => bridge.invoke('botSessions.signOutAll', {}), readRemoved);
}
