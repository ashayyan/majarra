/**
 * Devin over the bridge (owner, 2026-12-17). Every answer is read field by field; calls never
 * throw: the screen gets a value or a code (main's API_PROVIDER_*, NOT_IMPLEMENTED…, or
 * UNAVAILABLE / BAD_RESPONSE here). No call sends or receives the token: Paste has main read the
 * clipboard.
 */
import { DEVIN_HEALTH, type DevinHealth, type DevinView, type MajarraBridge } from '../bridge';

export type DevinResult<T> = { ok: true; value: T } | { ok: false; code: string };

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

async function answerOf(run: () => Promise<unknown>): Promise<DevinResult<unknown>> {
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
  return { ok: true, value: answer.data };
}

async function view(run: () => Promise<unknown>): Promise<DevinResult<DevinView>> {
  const answer = await answerOf(run);
  if (!answer.ok) return answer;
  const v = answer.value;
  if (!isRecord(v) || typeof v.hasKey !== 'boolean' || Object.keys(v).length !== 1) return { ok: false, code: 'BAD_RESPONSE' };
  return { ok: true, value: { hasKey: v.hasKey } };
}

export const getDevin = (bridge: MajarraBridge) => view(() => bridge.invoke('devin.get', {}));
export const pasteDevinToken = (bridge: MajarraBridge) => view(() => bridge.invoke('devin.pasteKey', {}));
export const forgetDevinToken = (bridge: MajarraBridge) => view(() => bridge.invoke('devin.forget', {}));

export async function checkDevin(bridge: MajarraBridge): Promise<DevinResult<DevinHealth>> {
  const answer = await answerOf(() => bridge.invoke('devin.check', {}));
  if (!answer.ok) return answer;
  const v = answer.value;
  if (!isRecord(v) || typeof v.health !== 'string' || !(DEVIN_HEALTH as readonly string[]).includes(v.health)) return { ok: false, code: 'BAD_RESPONSE' };
  return { ok: true, value: v.health as DevinHealth };
}
