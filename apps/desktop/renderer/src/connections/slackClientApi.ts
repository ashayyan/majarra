/**
 * Slack's MCP server with the person's own Slack app over the bridge (P6-B3). Every answer is read
 * field by field; calls never throw: the screen gets a value or a code (main's SLACK_* and
 * CONNECT_*, NOT_IMPLEMENTED…, or UNAVAILABLE / BAD_RESPONSE here). No call sends or receives a token.
 */
import { SLACK_CLIENT_ID_MAX, SLACK_CLIENT_ID_PATTERN, SLACK_CLIENT_STATUSES, type MajarraBridge, type SlackClientView } from '../bridge';

export type SlackClientResult = { ok: true; value: SlackClientView } | { ok: false; code: string };

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

export function readSlackClientView(raw: unknown): SlackClientView | null {
  if (!isRecord(raw)) return null;
  const { clientId, status } = raw;
  if (typeof clientId !== 'string' || clientId.length > SLACK_CLIENT_ID_MAX || (clientId !== '' && !SLACK_CLIENT_ID_PATTERN.test(clientId))) return null;
  if (typeof status !== 'string' || !(SLACK_CLIENT_STATUSES as readonly string[]).includes(status)) return null;
  return { clientId, status: status as SlackClientView['status'] };
}

/** A client id as pasted: spaces and line breaks gone. */
export function normalizeSlackClientId(typed: string): string {
  return typed.replace(/\s+/g, '');
}

async function call(run: () => Promise<unknown>): Promise<SlackClientResult> {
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
  const value = readSlackClientView(answer.data);
  return value === null ? { ok: false, code: 'BAD_RESPONSE' } : { ok: true, value };
}

export const getSlackClient = (bridge: MajarraBridge) => call(() => bridge.invoke('slackClient.get', {}));
export const setSlackClientId = (bridge: MajarraBridge, clientId: string) => call(() => bridge.invoke('slackClient.setClientId', { clientId }));
export const connectSlackClient = (bridge: MajarraBridge) => call(() => bridge.invoke('slackClient.connect', {}));
export const revokeSlackClient = (bridge: MajarraBridge) => call(() => bridge.invoke('slackClient.revoke', {}));
