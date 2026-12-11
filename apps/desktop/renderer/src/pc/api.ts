/**
 * Control of the PC over the bridge (P11-B10). Checked and never throws, like browser/api.ts.
 * Only the person allows apps and starts or stops control; a bot can do neither.
 */
import { PC_APPS_MAX, type BotPcApps, type BridgeChannel, type BridgeRequests, type MajarraBridge, type PcView } from '../bridge';

export type PcResult<T> = { ok: true; value: T } | { ok: false; code: string };

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null;

/** Mirrors pcAppExe in packages/shared/src/pc.ts: the program file, lower case, no folder. */
export function pcAppName(value: string): string | null {
  const name = value
    .normalize('NFKC')
    .trim()
    .replace(/^.*[\\/]/, '')
    .toLowerCase();
  return /^[a-z0-9][a-z0-9._ -]{0,95}\.exe$/.test(name) ? name : null;
}

export function readPcView(raw: unknown): PcView | null {
  if (!isRecord(raw) || Object.keys(raw).length !== 2) return null;
  const { ready, active } = raw;
  if (typeof ready !== 'boolean' || !Array.isArray(active) || active.length > 64) return null;
  if (!active.every((a): a is string => typeof a === 'string' && a.length > 0 && a.length <= 64)) return null;
  return { ready, active: [...active] };
}

export function readBotPcApps(raw: unknown): BotPcApps | null {
  if (!isRecord(raw) || Object.keys(raw).length !== 2) return null;
  const { botId, apps } = raw;
  if (typeof botId !== 'string' || !Array.isArray(apps) || apps.length > PC_APPS_MAX) return null;
  if (!apps.every((a): a is string => typeof a === 'string' && pcAppName(a) === a)) return null;
  return { botId, apps: [...apps] };
}

async function call<C extends BridgeChannel, T>(
  bridge: MajarraBridge,
  channel: C,
  payload: BridgeRequests[C],
  read: (data: unknown) => T | null,
): Promise<PcResult<T>> {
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

export const getPc = (bridge: MajarraBridge) => call(bridge, 'pc.get', {}, readPcView);
export const getPcApps = (bridge: MajarraBridge, botId: string) => call(bridge, 'pc.apps', { botId }, readBotPcApps);
export const setPcApps = (bridge: MajarraBridge, botId: string, apps: string[]) => call(bridge, 'pc.setApps', { botId, apps }, readBotPcApps);
export const startPc = (bridge: MajarraBridge, botId: string) => call(bridge, 'pc.start', { botId }, readPcView);
export const stopPc = (bridge: MajarraBridge, botId?: string) =>
  call(bridge, 'pc.stop', botId === undefined ? {} : { botId }, readPcView);
