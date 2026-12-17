/**
 * God mode over the bridge (2026-12-17). Checked and never throws, like pc/api.ts. Only the person
 * turns it on, from the warning screen with the typed phrase; main checks the phrase again.
 */
import {
  GOD_MODE_CAP_MAX,
  GOD_MODE_CURRENCIES,
  GOD_MODE_WINDOWS,
  type BridgeChannel,
  type BridgeRequests,
  type GodModeScope,
  type GodModeSession,
  type GodModeView,
  type MajarraBridge,
} from '../bridge';
import ar from '../i18n/ar.json';
import en from '../i18n/en.json';

export type GodResult<T> = { ok: true; value: T } | { ok: false; code: string };

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null;

const fold = (s: string): string =>
  s
    .normalize('NFKC')
    .replace(/\p{Mn}|\u0640/gu, '')
    .replace(/[\u0622\u0623\u0625]/g, '\u0627')
    .replace(/\u0629/g, '\u0647')
    .toLowerCase()
    .replace(/[\s.!،,]+/g, ' ')
    .trim();

/** The phrase in either language, as shared/god-mode.ts's godPhraseMatches reads it. */
export function godPhraseMatches(typed: string): boolean {
  const t = fold(typed);
  return t !== '' && (t === fold(en.godPhrase) || t === fold(ar.godPhrase));
}

function readScope(raw: unknown): GodModeScope | null {
  if (!isRecord(raw)) return null;
  if (raw.kind === 'chat' && typeof raw.threadId === 'string' && Object.keys(raw).length === 2) return { kind: 'chat', threadId: raw.threadId };
  if (raw.kind === 'bot' && typeof raw.botId === 'string' && Object.keys(raw).length === 2) return { kind: 'bot', botId: raw.botId };
  return null;
}

const money = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= GOD_MODE_CAP_MAX;
const isTime = (v: unknown): v is string => typeof v === 'string' && v.length <= 40 && !Number.isNaN(Date.parse(v));

function readSession(raw: unknown): GodModeSession | null {
  if (!isRecord(raw)) return null;
  const { id, scope, startedAt, endsAt, untilJobEnd, cap, currency, spent } = raw;
  const s = readScope(scope);
  if (typeof id !== 'string' || id.length === 0 || id.length > 64 || s === null) return null;
  if (!isTime(startedAt) || !isTime(endsAt) || typeof untilJobEnd !== 'boolean' || !money(cap) || !money(spent)) return null;
  if (!(GOD_MODE_CURRENCIES as readonly unknown[]).includes(currency)) return null;
  return { id, scope: s, startedAt, endsAt, untilJobEnd, cap, currency: currency as GodModeSession['currency'], spent };
}

export function readGodView(raw: unknown): GodModeView | null {
  if (!isRecord(raw) || !Array.isArray(raw.sessions) || typeof raw.paymentReady !== 'boolean' || raw.sessions.length > 32) return null;
  const sessions = raw.sessions.map(readSession);
  if (sessions.some((s) => s === null)) return null;
  return { sessions: sessions as GodModeSession[], paymentReady: raw.paymentReady };
}

async function call<C extends BridgeChannel>(bridge: MajarraBridge, channel: C, payload: BridgeRequests[C]): Promise<GodResult<GodModeView>> {
  let answer: unknown;
  try {
    answer = await bridge.invoke(channel, payload);
  } catch {
    return { ok: false, code: 'UNAVAILABLE' };
  }
  if (!isRecord(answer) || typeof answer.ok !== 'boolean') return { ok: false, code: 'BAD_RESPONSE' };
  if (!answer.ok) {
    const code = isRecord(answer.error) && typeof answer.error.code === 'string' ? answer.error.code : 'BAD_RESPONSE';
    return { ok: false, code };
  }
  const value = readGodView(answer.data);
  return value === null ? { ok: false, code: 'BAD_RESPONSE' } : { ok: true, value };
}

export const getGodMode = (bridge: MajarraBridge) => call(bridge, 'godMode.get', {});
export const enableGodMode = (bridge: MajarraBridge, request: BridgeRequests['godMode.enable']) => call(bridge, 'godMode.enable', request);
export const stopGodMode = (bridge: MajarraBridge, id?: string) => call(bridge, 'godMode.stop', id === undefined ? {} : { id });

export { GOD_MODE_WINDOWS, GOD_MODE_CURRENCIES, GOD_MODE_CAP_MAX };

/** Seconds left until the soonest session turns itself off, never below 0. */
export function secondsLeft(view: GodModeView, now: number): number {
  const ends = view.sessions.map((s) => Date.parse(s.endsAt));
  if (ends.length === 0) return 0;
  return Math.max(0, Math.ceil((Math.min(...ends) - now) / 1000));
}

/** 59:07, or 3:59:07 past an hour; digits as they are, the caller places them. */
export function clock(seconds: number): string {
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  const s = seconds % 60;
  const two = (n: number) => String(n).padStart(2, '0');
  return h > 0 ? `${h}:${two(m)}:${two(s)}` : `${m}:${two(s)}`;
}
