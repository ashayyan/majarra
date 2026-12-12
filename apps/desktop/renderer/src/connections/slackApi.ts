/**
 * Bots in Slack over the bridge (P12-I1). Every answer is read field by field; calls never throw:
 * the screen gets a value or a code (main's SLACK_*, NOT_IMPLEMENTED…, or UNAVAILABLE /
 * BAD_RESPONSE here). No call sends or receives a token.
 */
import { SLACK_FAILURES, SLACK_OWNER_PATTERN, SLACK_STATES, type MajarraBridge, type SlackView } from '../bridge';

export type SlackResult<T> = { ok: true; value: T } | { ok: false; code: string };

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const oneOf = <T extends string>(list: readonly T[], v: unknown): v is T => typeof v === 'string' && (list as readonly string[]).includes(v);

export function readSlackView(raw: unknown): SlackView | null {
  if (!isRecord(raw)) return null;
  const { enabled, ownerId, botId, appToken, botToken, state, failure } = raw;
  if (typeof enabled !== 'boolean' || typeof appToken !== 'boolean' || typeof botToken !== 'boolean') return null;
  if (typeof ownerId !== 'string' || !SLACK_OWNER_PATTERN.test(ownerId)) return null;
  if (botId !== null && (typeof botId !== 'string' || botId === '')) return null;
  if (!oneOf(SLACK_STATES, state) || (failure !== null && !oneOf(SLACK_FAILURES, failure))) return null;
  return { enabled, ownerId, botId, appToken, botToken, state, failure };
}

/** A member ID as typed: spaces gone, capital letters. Empty stays empty. */
export function normalizeOwnerId(typed: string): string {
  return typed.replace(/\s+/g, '').toUpperCase();
}

async function call(run: () => Promise<unknown>): Promise<SlackResult<SlackView>> {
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
  const value = readSlackView(answer.data);
  return value === null ? { ok: false, code: 'BAD_RESPONSE' } : { ok: true, value };
}

export const getSlack = (bridge: MajarraBridge) => call(() => bridge.invoke('slack.get', {}));

export const setSlack = (bridge: MajarraBridge, choice: { enabled: boolean; ownerId: string; botId: string | null }) =>
  call(() => bridge.invoke('slack.set', { enabled: choice.enabled, ownerId: choice.ownerId, botId: choice.botId }));

export const pasteSlackToken = (bridge: MajarraBridge, kind: 'app' | 'bot') => call(() => bridge.invoke('slack.pasteToken', { kind }));

export const forgetSlack = (bridge: MajarraBridge) => call(() => bridge.invoke('slack.forget', {}));
