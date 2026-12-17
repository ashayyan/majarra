/**
 * P5-B3: the update check over the bridge. Checked and never throws, like notifications.ts.
 * The renderer never names a version or an address: main builds the release page itself.
 */
import { UPDATE_MODES, UPDATE_STATES, type MajarraBridge, type UpdateStatusView } from '../bridge';

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null;
const BUILD = /^\d{1,6}\.\d{1,6}\.\d{1,6}(-[0-9A-Za-z.-]{1,40})?$/;
const FIELDS = 'check,checkedAt,current,latest,mode,notice,progress,state';

export type UpdatesResult = { ok: true; status: UpdateStatusView } | { ok: false; code: string };

/** One answer (or updates.changed push): exactly the eight fields, a version as the latest. */
export function readUpdateStatus(raw: unknown): UpdateStatusView | null {
  if (!isRecord(raw) || Object.keys(raw).sort().join(',') !== FIELDS) return null;
  if (typeof raw.check !== 'boolean' || typeof raw.notice !== 'boolean') return null;
  if (typeof raw.state !== 'string' || !(UPDATE_STATES as readonly string[]).includes(raw.state)) return null;
  if (typeof raw.mode !== 'string' || !(UPDATE_MODES as readonly string[]).includes(raw.mode)) return null;
  if (typeof raw.current !== 'string' || !BUILD.test(raw.current)) return null;
  if (raw.latest !== null && (typeof raw.latest !== 'string' || !BUILD.test(raw.latest))) return null;
  if (raw.progress !== null && (typeof raw.progress !== 'number' || !Number.isInteger(raw.progress) || raw.progress < 0 || raw.progress > 100)) {
    return null;
  }
  if (raw.checkedAt !== null && (typeof raw.checkedAt !== 'number' || !Number.isInteger(raw.checkedAt) || raw.checkedAt < 0)) return null;
  if (raw.state === 'available' && raw.latest === null) return null;
  return {
    check: raw.check,
    state: raw.state as UpdateStatusView['state'],
    mode: raw.mode as UpdateStatusView['mode'],
    current: raw.current,
    latest: raw.latest,
    progress: raw.progress,
    notice: raw.notice,
    checkedAt: raw.checkedAt,
  };
}

async function call(run: () => Promise<unknown>): Promise<{ ok: true; data: unknown } | { ok: false; code: string }> {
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
  return { ok: true, data: reply.data };
}

async function status(run: () => Promise<unknown>): Promise<UpdatesResult> {
  const reply = await call(run);
  if (!reply.ok) return reply;
  const read = readUpdateStatus(reply.data);
  return read ? { ok: true, status: read } : { ok: false, code: 'BAD_RESPONSE' };
}

export function getUpdateStatus(bridge: MajarraBridge): Promise<UpdatesResult> {
  if (!bridge.channels.includes('updates.status')) return Promise.resolve({ ok: false, code: 'NOT_IMPLEMENTED' });
  return status(() => bridge.invoke('updates.status', {}));
}

export function setUpdateCheck(bridge: MajarraBridge, check: boolean): Promise<UpdatesResult> {
  return status(() => bridge.invoke('updates.setCheck', { check }));
}

export function checkForUpdate(bridge: MajarraBridge): Promise<UpdatesResult> {
  return status(() => bridge.invoke('updates.checkNow', {}));
}

/** Auto mode: main quits and installs the ready update. True when it is restarting. */
export async function restartToUpdate(bridge: MajarraBridge): Promise<boolean> {
  if (!bridge.channels.includes('updates.restart')) return false;
  const reply = await call(() => bridge.invoke('updates.restart', {}));
  return reply.ok && isRecord(reply.data) && reply.data.restarting === true;
}

/** Auto mode: hide the notice; the update installs when Majarra quits. */
export function updateLater(bridge: MajarraBridge): Promise<UpdatesResult> {
  if (!bridge.channels.includes('updates.later')) return Promise.resolve({ ok: false, code: 'NOT_IMPLEMENTED' });
  return status(() => bridge.invoke('updates.later', {}));
}

/** Each status main pushes on updates.changed, checked; a bad payload is dropped. */
export function onUpdatesChanged(bridge: MajarraBridge, listener: (status: UpdateStatusView) => void): () => void {
  if (!bridge.onUpdatesChanged) return () => undefined;
  return bridge.onUpdatesChanged((payload) => {
    const read = readUpdateStatus(payload);
    if (read) listener(read);
  });
}

/** True when main opened the release page. */
export async function openUpdatePage(bridge: MajarraBridge): Promise<boolean> {
  const reply = await call(() => bridge.invoke('updates.openPage', {}));
  return reply.ok && isRecord(reply.data) && reply.data.opened === true;
}
