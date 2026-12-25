/**
 * Connector sign-ins over the bridge (P6-F1, backend P6-B2). Main keeps every token in the
 * encrypted vault; what reaches the renderer is a ConnectionView, and this reader copies only its
 * known fields, so even a main that sent more could not put a token into renderer state. Every
 * call is checked and never throws: the screen gets a value or a code. Codes are main's
 * (CONNECTION_ERROR_CODES, SECRET_STORE_UNAVAILABLE, INVALID_PAYLOAD…) or the renderer's
 * UNAVAILABLE (the call itself failed) and BAD_RESPONSE (an answer of the wrong shape).
 */
import {
  CONNECTION_NAME_MAX,
  CONNECTION_STATUSES,
  type BridgeChannel,
  type BridgeRequests,
  type ConnectionStatus,
  type ConnectionView,
  type MajarraBridge,
} from '../bridge';
import type { MessageKey } from '../i18n';

export type ConnectionResult<T> = { ok: true; value: T } | { ok: false; code: string };

/** Longest server address the screen sends (main allows the same). */
export const CONNECTION_URL_MAX = 2000;

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null;
const isId = (v: unknown): v is string => typeof v === 'string' && v.length > 0 && v.length <= 128;
const isStatus = (v: unknown): v is ConnectionStatus => (CONNECTION_STATUSES as readonly unknown[]).includes(v);

/**
 * Where a sign-in may start: https anywhere, or http on this machine (a server the person runs
 * locally). No user name or password in the address and no fragment, as main requires.
 */
export function isConnectionUrl(text: string): boolean {
  if (text.length === 0 || text.length > CONNECTION_URL_MAX) return false;
  let url: URL;
  try {
    url = new URL(text);
  } catch {
    return false;
  }
  if (url.username !== '' || url.password !== '' || url.hash !== '') return false;
  if (url.protocol === 'https:') return true;
  return url.protocol === 'http:' && (url.hostname === 'localhost' || url.hostname === '127.0.0.1' || url.hostname === '[::1]');
}

/** One connection from main, field by field. Anything off-shape is null; any other field is dropped. */
export function readConnection(raw: unknown): ConnectionView | null {
  if (!isRecord(raw)) return null;
  const { id, name, serverUrl, status, scope, expiresAt, connectedAt } = raw;
  if (!isId(id) || typeof name !== 'string' || name === '' || name.length > CONNECTION_NAME_MAX) return null;
  if (typeof serverUrl !== 'string' || !isConnectionUrl(serverUrl) || !isStatus(status)) return null;
  if (scope !== null && (typeof scope !== 'string' || scope.length > 2000)) return null;
  if (expiresAt !== null && (typeof expiresAt !== 'number' || !Number.isFinite(expiresAt))) return null;
  if (typeof connectedAt !== 'string' || connectedAt.length > 64) return null;
  return { id, name, serverUrl, status, scope, expiresAt, connectedAt };
}

async function call<C extends BridgeChannel, T>(
  bridge: MajarraBridge,
  channel: C,
  payload: BridgeRequests[C],
  read: (data: unknown) => T | null,
): Promise<ConnectionResult<T>> {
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
  const value = read(answer.data);
  return value === null ? { ok: false, code: 'BAD_RESPONSE' } : { ok: true, value };
}

/** Every sign-in Majarra keeps, oldest first as main lists them. */
export function listConnections(bridge: MajarraBridge): Promise<ConnectionResult<ConnectionView[]>> {
  return call(bridge, 'connection.list', {}, (data) => {
    if (!isRecord(data) || !Array.isArray(data.connections)) return null;
    const all = data.connections.map(readConnection);
    return all.every((c) => c !== null) ? (all as ConnectionView[]) : null;
  });
}

/**
 * Opens the server's sign-in page in the person's browser; resolves once they finish there. A
 * second connect to the same server signs in again and keeps the connection's id.
 */
export function connect(bridge: MajarraBridge, serverUrl: string, name: string): Promise<ConnectionResult<ConnectionView>> {
  return call(bridge, 'connection.connect', { serverUrl, name: name.trim() }, readConnection);
}

/** Forgets one sign-in. Nothing to forget reads as NOT_FOUND. */
export async function revokeConnection(bridge: MajarraBridge, id: string): Promise<ConnectionResult<true>> {
  const result = await call(bridge, 'connection.revoke', { id }, (data) =>
    isRecord(data) && typeof data.revoked === 'boolean' ? data.revoked : null,
  );
  if (!result.ok) return result;
  return result.value ? { ok: true, value: true } : { ok: false, code: 'NOT_FOUND' };
}

/** Forgets every sign-in; resolves how many there were. */
export function revokeAllConnections(bridge: MajarraBridge): Promise<ConnectionResult<number>> {
  return call(bridge, 'connection.revokeAll', {}, (data) =>
    isRecord(data) && typeof data.revoked === 'number' && Number.isInteger(data.revoked) && data.revoked >= 0 ? data.revoked : null,
  );
}

/** Words for a refused call, by main's code. Anything else reads as a plain failure. */
const ERROR_WORDS: Readonly<Record<string, MessageKey>> = {
  CONNECT_DENIED: 'connErrDenied',
  CONNECT_TIMEOUT: 'connErrTimeout',
  CONNECT_BUSY: 'connErrBusy',
  CONNECT_UNSUPPORTED: 'connErrUnsupported',
  CONNECT_FAILED: 'connErrFailed',
  SECRET_STORE_UNAVAILABLE: 'connErrNoVault',
  INVALID_PAYLOAD: 'connErrAddress',
  NOT_FOUND: 'connErrGone',
  SECRET_IN_TEXT: 'keyOutToSave',
};
/** The words for a refused connection.connect, by main's code. */
export const connectErrorKey = (code: string): MessageKey => ERROR_WORDS[code] ?? 'connErrOther';
