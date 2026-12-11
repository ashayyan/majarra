/**
 * Phone push settings over the bridge (P11-B2). Every answer is read field by field; calls never
 * throw: the screen gets a value or a code (main's PHONE_*, NOT_IMPLEMENTED…, or UNAVAILABLE /
 * BAD_RESPONSE here).
 */
import { PHONE_SERVER_MAX, PHONE_TOPIC_PATTERN, type MajarraBridge, type PhoneSettingsView } from '../bridge';

export type PhoneResult<T> = { ok: true; value: T } | { ok: false; code: string };

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/** An https server root with nothing after the name (a trailing "/" is fine). */
export function isPhoneServer(v: unknown): v is string {
  if (typeof v !== 'string' || v.length > PHONE_SERVER_MAX || v.includes('?') || v.includes('#')) return false;
  try {
    const url = new URL(v);
    return url.protocol === 'https:' && url.username === '' && url.password === '' && (url.pathname === '/' || url.pathname === '');
  } catch {
    return false;
  }
}

export function readPhoneSettings(raw: unknown): PhoneSettingsView | null {
  if (!isRecord(raw)) return null;
  const { enabled, server, topic, showGoal } = raw;
  if (typeof enabled !== 'boolean' || typeof showGoal !== 'boolean') return null;
  if (!isPhoneServer(server)) return null;
  if (typeof topic !== 'string' || !PHONE_TOPIC_PATTERN.test(topic)) return null;
  return { enabled, server, topic, showGoal };
}

async function call<T>(run: () => Promise<unknown>, read: (data: unknown) => T | null): Promise<PhoneResult<T>> {
  let answer: unknown;
  try {
    answer = await run();
  } catch {
    return { ok: false, code: 'UNAVAILABLE' };
  }
  if (!isRecord(answer) || typeof answer.ok !== 'boolean') return { ok: false, code: 'BAD_RESPONSE' };
  if (!answer.ok) {
    const code = isRecord(answer.error) && typeof answer.error.code === 'string' ? answer.error.code : 'BAD_RESPONSE';
    return { ok: false, code };
  }
  const value = read(answer.data);
  return value === null ? { ok: false, code: 'BAD_RESPONSE' } : { ok: true, value };
}

export function getPhone(bridge: MajarraBridge): Promise<PhoneResult<PhoneSettingsView>> {
  return call(() => bridge.invoke('phone.get', {}), readPhoneSettings);
}

export function setPhone(
  bridge: MajarraBridge,
  choice: { enabled: boolean; server: string; showGoal: boolean; newTopic?: boolean },
): Promise<PhoneResult<PhoneSettingsView>> {
  const payload = {
    enabled: choice.enabled,
    server: choice.server.trim(),
    showGoal: choice.showGoal,
    ...(choice.newTopic === true && { newTopic: true }),
  };
  return call(() => bridge.invoke('phone.set', payload), readPhoneSettings);
}

export function testPhone(bridge: MajarraBridge): Promise<PhoneResult<true>> {
  return call(
    () => bridge.invoke('phone.test', {}),
    (data) => (isRecord(data) && data.sent === true ? true : null),
  );
}
