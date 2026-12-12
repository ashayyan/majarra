/**
 * P5-B6: keep working in the background, over the bridge. Checked and never throws, like
 * settings/notifications.ts.
 */
import { LOGIN_ITEM_KINDS, type BackgroundSettingsView, type MajarraBridge } from '../bridge';

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null;

export type BackgroundResult = { ok: true; settings: BackgroundSettingsView } | { ok: false; code: string };

/** One answer: exactly the two switches and how this PC starts Majarra at sign-in. */
export function readBackground(raw: unknown): BackgroundSettingsView | null {
  if (!isRecord(raw) || Object.keys(raw).sort().join(',') !== 'keepWorking,loginItem,startAtLogin') return null;
  if (typeof raw.keepWorking !== 'boolean' || typeof raw.startAtLogin !== 'boolean') return null;
  const kind = LOGIN_ITEM_KINDS.find((k) => k === raw.loginItem);
  if (!kind) return null;
  return { keepWorking: raw.keepWorking, startAtLogin: raw.startAtLogin, loginItem: kind };
}

async function answer(run: () => Promise<unknown>): Promise<BackgroundResult> {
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
  const settings = readBackground(reply.data);
  return settings ? { ok: true, settings } : { ok: false, code: 'BAD_RESPONSE' };
}

export function getBackground(bridge: MajarraBridge): Promise<BackgroundResult> {
  if (!bridge.channels.includes('settings.getBackground')) return Promise.resolve({ ok: false, code: 'NOT_IMPLEMENTED' });
  return answer(() => bridge.invoke('settings.getBackground', {}));
}

export function setBackground(bridge: MajarraBridge, settings: { keepWorking: boolean; startAtLogin: boolean }): Promise<BackgroundResult> {
  return answer(() => bridge.invoke('settings.setBackground', settings));
}
