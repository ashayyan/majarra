/**
 * Gmail with the person's own Google client over the bridge (P6-B5). Every answer is read field by
 * field; calls never throw: the screen gets a value or a code (main's GMAIL_* and CONNECT_*,
 * NOT_IMPLEMENTED…, or UNAVAILABLE / BAD_RESPONSE here). No call sends or receives a secret or a token.
 */
import { GMAIL_CLIENT_STATUSES, GOOGLE_CLIENT_ID_MAX, GOOGLE_CLIENT_ID_PATTERN, type GmailClientView, type GoogleApp, type MajarraBridge } from '../bridge';

export type GmailClientResult = { ok: true; value: GmailClientView } | { ok: false; code: string };

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

export function readGmailClientView(raw: unknown): GmailClientView | null {
  if (!isRecord(raw)) return null;
  const { clientId, secretSaved, status, calendar, drive } = raw;
  if (typeof clientId !== 'string' || clientId.length > GOOGLE_CLIENT_ID_MAX || (clientId !== '' && !GOOGLE_CLIENT_ID_PATTERN.test(clientId))) return null;
  if (typeof secretSaved !== 'boolean') return null;
  const isStatus = (v: unknown): v is GmailClientView['status'] => typeof v === 'string' && (GMAIL_CLIENT_STATUSES as readonly string[]).includes(v);
  if (!isStatus(status) || !isStatus(calendar) || !isStatus(drive)) return null;
  return { clientId, secretSaved, status, calendar, drive };
}

/** A client id as pasted: spaces and line breaks gone. */
export function normalizeClientId(typed: string): string {
  return typed.replace(/\s+/g, '');
}

async function call(run: () => Promise<unknown>): Promise<GmailClientResult> {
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
  const value = readGmailClientView(answer.data);
  return value === null ? { ok: false, code: 'BAD_RESPONSE' } : { ok: true, value };
}

export const getGmailClient = (bridge: MajarraBridge) => call(() => bridge.invoke('gmailClient.get', {}));
export const setGmailClientId = (bridge: MajarraBridge, clientId: string) => call(() => bridge.invoke('gmailClient.setClientId', { clientId }));
export const pasteGmailSecret = (bridge: MajarraBridge) => call(() => bridge.invoke('gmailClient.pasteSecret', {}));
/** No app: Gmail, with the same empty payload as before. */
export const connectGoogleApp = (bridge: MajarraBridge, app: GoogleApp = 'gmail') =>
  call(() => bridge.invoke('gmailClient.connect', app === 'gmail' ? {} : { app }));
export const revokeGoogleApp = (bridge: MajarraBridge, app: GoogleApp = 'gmail') =>
  call(() => bridge.invoke('gmailClient.revoke', app === 'gmail' ? {} : { app }));
export const connectGmail = (bridge: MajarraBridge) => connectGoogleApp(bridge);
export const revokeGmail = (bridge: MajarraBridge) => revokeGoogleApp(bridge);
export const forgetGmailClient = (bridge: MajarraBridge) => call(() => bridge.invoke('gmailClient.forget', {}));
