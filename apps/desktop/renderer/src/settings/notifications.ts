/**
 * P12-F3: notification preferences over the bridge. Checked and never throws, like
 * rooms/botToBot.ts.
 */
import type { MajarraBridge, NotificationSettingsView } from '../bridge';

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null;
const CLOCK = /^([01]\d|2[0-3]):[0-5]\d$/;

export const NOTIFY_KINDS = ['jobs', 'followUps', 'offers', 'brief'] as const;
export type NotifyKind = (typeof NOTIFY_KINDS)[number];

export type NotificationsResult = { ok: true; settings: NotificationSettingsView } | { ok: false; code: string };

/** One answer: exactly the four switches and quiet hours (or null). */
export function readNotifications(raw: unknown): NotificationSettingsView | null {
  if (!isRecord(raw) || Object.keys(raw).sort().join(',') !== 'brief,followUps,jobs,offers,quiet') return null;
  if (!NOTIFY_KINDS.every((k) => typeof raw[k] === 'boolean')) return null;
  const q = raw.quiet;
  let quiet: NotificationSettingsView['quiet'] = null;
  if (q !== null) {
    if (!isRecord(q) || typeof q.from !== 'string' || typeof q.to !== 'string' || !CLOCK.test(q.from) || !CLOCK.test(q.to)) return null;
    quiet = { from: q.from, to: q.to };
  }
  return { jobs: raw.jobs as boolean, followUps: raw.followUps as boolean, offers: raw.offers as boolean, brief: raw.brief as boolean, quiet };
}

/** A clock time the person typed, as HH:MM, or null. */
export function isClockTime(v: string): boolean {
  return CLOCK.test(v);
}

async function answer(run: () => Promise<unknown>): Promise<NotificationsResult> {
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
  const settings = readNotifications(reply.data);
  return settings ? { ok: true, settings } : { ok: false, code: 'BAD_RESPONSE' };
}

export function getNotifications(bridge: MajarraBridge): Promise<NotificationsResult> {
  if (!bridge.channels.includes('settings.getNotifications')) return Promise.resolve({ ok: false, code: 'NOT_IMPLEMENTED' });
  return answer(() => bridge.invoke('settings.getNotifications', {}));
}

export function setNotifications(bridge: MajarraBridge, settings: NotificationSettingsView): Promise<NotificationsResult> {
  return answer(() => bridge.invoke('settings.setNotifications', settings));
}
