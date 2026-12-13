/**
 * Messaging gateway v1, Telegram, over the bridge (P8-B6). Every answer is read field by field;
 * calls never throw: the screen gets a value or a code (main's TELEGRAM_*, NOT_IMPLEMENTED…, or
 * UNAVAILABLE / BAD_RESPONSE here). No call sends or receives the token or a chat id.
 */
import {
  TELEGRAM_FAILURES,
  TELEGRAM_PAIR_CODE_PATTERN,
  TELEGRAM_PAIRED_MAX,
  TELEGRAM_STATES,
  type MajarraBridge,
  type TelegramRoute,
  type TelegramView,
} from '../bridge';

export type TelegramResult<T> = { ok: true; value: T } | { ok: false; code: string };

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const oneOf = <T extends string>(list: readonly T[], v: unknown): v is T => typeof v === 'string' && (list as readonly string[]).includes(v);
const id = (v: unknown): v is string => typeof v === 'string' && v.length > 0 && v.length <= 64;

function readRoute(raw: unknown): TelegramRoute | null {
  if (!isRecord(raw)) return null;
  if (raw.kind === 'chat') return { kind: 'chat' };
  if (raw.kind === 'bot' && id(raw.botId)) return { kind: 'bot', botId: raw.botId };
  if (raw.kind === 'room' && id(raw.roomId)) return { kind: 'room', roomId: raw.roomId };
  return null;
}

export function readTelegramView(raw: unknown): TelegramView | null {
  if (!isRecord(raw)) return null;
  const { enabled, route, token, paired, pairing, state, failure } = raw;
  if (typeof enabled !== 'boolean' || typeof token !== 'boolean') return null;
  const r = readRoute(route);
  if (r === null) return null;
  if (typeof paired !== 'number' || !Number.isInteger(paired) || paired < 0 || paired > TELEGRAM_PAIRED_MAX) return null;
  let code: TelegramView['pairing'] = null;
  if (pairing !== null) {
    if (!isRecord(pairing) || typeof pairing.code !== 'string' || !TELEGRAM_PAIR_CODE_PATTERN.test(pairing.code)) return null;
    if (typeof pairing.expiresAt !== 'string' || Number.isNaN(Date.parse(pairing.expiresAt))) return null;
    code = { code: pairing.code, expiresAt: pairing.expiresAt };
  }
  if (!oneOf(TELEGRAM_STATES, state) || (failure !== null && !oneOf(TELEGRAM_FAILURES, failure))) return null;
  return { enabled, route: r, token, paired, pairing: code, state, failure };
}

/** The route as a select's value: "chat", "bot:<id>" or "room:<id>". */
export function routeValue(route: TelegramRoute): string {
  if (route.kind === 'bot') return `bot:${route.botId}`;
  if (route.kind === 'room') return `room:${route.roomId}`;
  return 'chat';
}

export function routeFromValue(value: string): TelegramRoute | null {
  if (value === 'chat') return { kind: 'chat' };
  const [kind, rest] = [value.slice(0, value.indexOf(':')), value.slice(value.indexOf(':') + 1)];
  if (kind === 'bot' && id(rest)) return { kind: 'bot', botId: rest };
  if (kind === 'room' && id(rest)) return { kind: 'room', roomId: rest };
  return null;
}

async function call(run: () => Promise<unknown>): Promise<TelegramResult<TelegramView>> {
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
  const value = readTelegramView(answer.data);
  return value === null ? { ok: false, code: 'BAD_RESPONSE' } : { ok: true, value };
}

export const getTelegram = (bridge: MajarraBridge) => call(() => bridge.invoke('telegram.get', {}));

export const setTelegram = (bridge: MajarraBridge, choice: { enabled: boolean; route: TelegramRoute }) =>
  call(() => bridge.invoke('telegram.set', { enabled: choice.enabled, route: choice.route }));

export const pasteTelegramToken = (bridge: MajarraBridge) => call(() => bridge.invoke('telegram.pasteToken', {}));

export const pairTelegram = (bridge: MajarraBridge) => call(() => bridge.invoke('telegram.pair', {}));

export const unpairTelegram = (bridge: MajarraBridge) => call(() => bridge.invoke('telegram.unpair', {}));

export const forgetTelegram = (bridge: MajarraBridge) => call(() => bridge.invoke('telegram.forget', {}));
