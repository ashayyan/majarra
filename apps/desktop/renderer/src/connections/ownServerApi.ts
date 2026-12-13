/**
 * Majarra on the person's own server over the bridge (P10-B5). Every answer is read field by
 * field; calls never throw: the screen gets a view or a code (main's OWN_SERVER_*, NOT_IMPLEMENTED…,
 * or UNAVAILABLE / BAD_RESPONSE here). No call sends or receives a pairing text, device key or API key.
 */
import {
  OWN_SERVER_ENGINES,
  OWN_SERVER_ROUTINES_MAX,
  OWN_SERVER_RUN_STATUSES,
  type MajarraBridge,
  type OwnServerEngine,
  type OwnServerRoutineView,
  type OwnServerView,
} from '../bridge';

export type OwnServerResult = { ok: true; value: OwnServerView } | { ok: false; code: string };

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const oneOf = <T extends string>(list: readonly T[], v: unknown): v is T => typeof v === 'string' && (list as readonly string[]).includes(v);
const text = (v: unknown, max: number): v is string => typeof v === 'string' && v.length <= max;
const textOrNull = (v: unknown, max: number): v is string | null => v === null || text(v, max);
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function readEngines(raw: unknown): OwnServerEngine[] | null {
  if (!Array.isArray(raw) || raw.length > OWN_SERVER_ENGINES.length) return null;
  return raw.every((e) => oneOf(OWN_SERVER_ENGINES, e)) ? (raw as OwnServerEngine[]) : null;
}

function readRoutine(raw: unknown): OwnServerRoutineView | null {
  if (!isRecord(raw)) return null;
  const { id, name, engine, enabled, nextRunAt, lastStatus, lastAt } = raw;
  if (typeof id !== 'string' || !UUID.test(id) || !text(name, 200) || !text(engine, 40) || typeof enabled !== 'boolean') return null;
  if (!textOrNull(nextRunAt, 64) || !textOrNull(lastAt, 64)) return null;
  if (lastStatus !== null && !oneOf(OWN_SERVER_RUN_STATUSES, lastStatus)) return null;
  return { id, name, engine, enabled, nextRunAt, lastStatus, lastAt };
}

export function readOwnServerView(raw: unknown): OwnServerView | null {
  if (!isRecord(raw)) return null;
  const { server, reachable, keysHere, keysThere, routines } = raw;
  let paired: OwnServerView['server'] = null;
  if (server !== null) {
    if (!isRecord(server)) return null;
    const { host, port, version, pairedAt } = server;
    if (!text(host, 260) || host.length === 0 || typeof port !== 'number' || !Number.isInteger(port) || port < 1 || port > 65535) return null;
    if (!text(version, 40) || typeof pairedAt !== 'string' || Number.isNaN(Date.parse(pairedAt))) return null;
    paired = { host, port, version, pairedAt };
  }
  if (typeof reachable !== 'boolean') return null;
  const here = readEngines(keysHere);
  const there = readEngines(keysThere);
  if (here === null || there === null) return null;
  if (!Array.isArray(routines) || routines.length > OWN_SERVER_ROUTINES_MAX) return null;
  const list = routines.map(readRoutine);
  if (list.some((r) => r === null)) return null;
  return { server: paired, reachable, keysHere: here, keysThere: there, routines: list as OwnServerRoutineView[] };
}

async function call(run: () => Promise<unknown>): Promise<OwnServerResult> {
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
  const value = readOwnServerView(answer.data);
  return value === null ? { ok: false, code: 'BAD_RESPONSE' } : { ok: true, value };
}

export const getOwnServer = (bridge: MajarraBridge) => call(() => bridge.invoke('ownServer.get', {}));
export const pasteOwnServerPairing = (bridge: MajarraBridge) => call(() => bridge.invoke('ownServer.pastePairing', {}));
export const sendOwnServerKey = (bridge: MajarraBridge, engine: OwnServerEngine) => call(() => bridge.invoke('ownServer.sendKey', { engine }));
export const removeOwnServerKey = (bridge: MajarraBridge, engine: OwnServerEngine) => call(() => bridge.invoke('ownServer.removeKey', { engine }));
export const pushOwnServerRoutine = (bridge: MajarraBridge, routineId: string) => call(() => bridge.invoke('ownServer.pushRoutine', { routineId }));
export const removeOwnServerRoutine = (bridge: MajarraBridge, id: string) => call(() => bridge.invoke('ownServer.removeRoutine', { id }));
export const runOwnServerRoutine = (bridge: MajarraBridge, id: string) => call(() => bridge.invoke('ownServer.runRoutine', { id }));
export const forgetOwnServer = (bridge: MajarraBridge) => call(() => bridge.invoke('ownServer.forget', {}));
