/**
 * Machines over the bridge (2026-12-19): where a bot or a chat works. Mirrors
 * packages/shared/src/machine.ts; checked and never throws, like pc/api.ts. Main judges every
 * path and builds every command; the window only sends what the person typed.
 */
import type { BridgeChannel, BridgeRequests, MajarraBridge } from '../bridge';

export const MACHINE_CLIS = ['claude', 'codex', 'copilot', 'opencode', 'agy', 'grok', 'cursor-agent'] as const;
export type MachineCli = (typeof MACHINE_CLIS)[number];
export const MACHINE_PROBLEMS = ['tool_missing', 'unreachable', 'host_key', 'auth', 'no_container', 'no_distro', 'unknown'] as const;
export type MachineProblem = (typeof MACHINE_PROBLEMS)[number];
export const MACHINES_MAX = 32;

/** Mirrors the patterns in packages/shared/src/machine.ts, so the form can say what is wrong before sending. */
export const WSL_DISTRO = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
export const SSH_HOST = /^(?:[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?)(?:\.[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?)*$|^[0-9A-Fa-f:]{2,45}$/;
export const SSH_USER = /^[A-Za-z_][A-Za-z0-9_.-]{0,31}$/;
export const DOCKER_NAME = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,127}$/;

type Stored = { id: string; name: string; createdAt: string };
export type MachineView =
  | (Stored & { kind: 'wsl'; distro: string })
  | (Stored & { kind: 'ssh'; host: string; port: number; user: string; keyFile: string | null; os: 'linux' | 'windows'; workdir: string })
  | (Stored & { kind: 'docker'; container: string; context: string | null; workdir: string });

type Draft<T> = T extends Stored ? Omit<T, 'id' | 'createdAt'> : never;
export type MachineDraft = Draft<MachineView>;

export interface MachineCheckView {
  machineId: string;
  reachable: boolean;
  os: 'linux' | 'windows' | 'other' | null;
  clis: MachineCli[];
  problem: MachineProblem | null;
}

/** Requests of the machine.* channels; BridgeRequests extends this. */
export interface MachineBridgeRequests {
  /** Resolves { machines }. */
  'machine.list': Record<string, never>;
  /** Resolves the machine; MACHINE_LIMIT, MACHINE_KEY_FILE (no file at the key path). */
  'machine.add': { draft: MachineDraft };
  /** Resolves { machines }; its bots and chats go back to this PC. */
  'machine.remove': { id: string };
  /** 'local' or a machine's id. Resolves MachineCheckView (codes only). */
  'machine.check': { id: string };
  /** Resolves { available, distros }. */
  'machine.wslDistros': Record<string, never>;
  /** Resolves { botId, machineId } (null: this PC). */
  'machine.ofBot': { botId: string };
  'machine.setForBot': { botId: string; machineId: string | null };
  /** Resolves { threadId, machineId } (null: its bot's machine). */
  'machine.ofThread': { threadId: string };
  'machine.setForThread': { threadId: string; machineId: string | null };
}

export type MachineResult<T> = { ok: true; value: T } | { ok: false; code: string };

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null;
const str = (v: unknown, max: number): v is string => typeof v === 'string' && v.length <= max;
const strOrNull = (v: unknown, max: number): v is string | null => v === null || str(v, max);

export function readMachine(raw: unknown): MachineView | null {
  if (!isRecord(raw) || !str(raw.id, 36) || !str(raw.name, 40) || !str(raw.createdAt, 64)) return null;
  const base = { id: raw.id, name: raw.name, createdAt: raw.createdAt };
  if (raw.kind === 'wsl' && str(raw.distro, 64)) return { ...base, kind: 'wsl', distro: raw.distro };
  if (
    raw.kind === 'ssh' &&
    str(raw.host, 253) &&
    typeof raw.port === 'number' &&
    str(raw.user, 32) &&
    strOrNull(raw.keyFile, 260) &&
    (raw.os === 'linux' || raw.os === 'windows') &&
    str(raw.workdir, 260)
  ) {
    return { ...base, kind: 'ssh', host: raw.host, port: raw.port, user: raw.user, keyFile: raw.keyFile, os: raw.os, workdir: raw.workdir };
  }
  if (raw.kind === 'docker' && str(raw.container, 128) && strOrNull(raw.context, 128) && str(raw.workdir, 260)) {
    return { ...base, kind: 'docker', container: raw.container, context: raw.context, workdir: raw.workdir };
  }
  return null;
}

export function readMachines(raw: unknown): MachineView[] | null {
  if (!isRecord(raw) || !Array.isArray(raw.machines) || raw.machines.length > MACHINES_MAX) return null;
  const list = raw.machines.map(readMachine);
  return list.every((m): m is MachineView => m !== null) ? list : null;
}

export function readCheck(raw: unknown): MachineCheckView | null {
  if (!isRecord(raw) || !str(raw.machineId, 36) || typeof raw.reachable !== 'boolean' || !Array.isArray(raw.clis)) return null;
  const os = raw.os;
  if (!(os === null || os === 'linux' || os === 'windows' || os === 'other')) return null;
  const problem = raw.problem;
  if (!(problem === null || (MACHINE_PROBLEMS as readonly unknown[]).includes(problem))) return null;
  const clis = raw.clis.filter((c): c is MachineCli => (MACHINE_CLIS as readonly unknown[]).includes(c));
  return { machineId: raw.machineId, reachable: raw.reachable, os, clis, problem: problem as MachineProblem | null };
}

const readPick =
  (key: 'botId' | 'threadId') =>
  (raw: unknown): string | null | undefined => {
    if (!isRecord(raw) || !str(raw[key], 36)) return undefined;
    return raw.machineId === null ? null : str(raw.machineId, 36) ? raw.machineId : undefined;
  };

async function call<C extends BridgeChannel, T>(
  bridge: MajarraBridge,
  channel: C,
  payload: BridgeRequests[C],
  /** Undefined: not the answer this channel gives. */
  read: (data: unknown) => T | undefined,
): Promise<MachineResult<T>> {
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
  return value === undefined ? { ok: false, code: 'BAD_RESPONSE' } : { ok: true, value };
}

const orBad =
  <T>(read: (raw: unknown) => T | null) =>
  (raw: unknown): T | undefined =>
    read(raw) ?? undefined;

const readPickBot = readPick('botId');
const readPickThread = readPick('threadId');
const readDistros = (raw: unknown): { available: boolean; distros: string[] } | null =>
  isRecord(raw) && typeof raw.available === 'boolean' && Array.isArray(raw.distros) && raw.distros.every((d) => typeof d === 'string' && WSL_DISTRO.test(d))
    ? { available: raw.available, distros: raw.distros as string[] }
    : null;

export const listMachines = (bridge: MajarraBridge) => call(bridge, 'machine.list', {}, orBad(readMachines));
export const addMachine = (bridge: MajarraBridge, draft: MachineDraft) => call(bridge, 'machine.add', { draft }, orBad(readMachine));
export const removeMachine = (bridge: MajarraBridge, id: string) => call(bridge, 'machine.remove', { id }, orBad(readMachines));
export const checkMachine = (bridge: MajarraBridge, id: string) => call(bridge, 'machine.check', { id }, orBad(readCheck));
export const wslDistros = (bridge: MajarraBridge) => call(bridge, 'machine.wslDistros', {}, orBad(readDistros));
export const machineOfBot = (bridge: MajarraBridge, botId: string) => call(bridge, 'machine.ofBot', { botId }, readPickBot);
export const setMachineForBot = (bridge: MajarraBridge, botId: string, machineId: string | null) =>
  call(bridge, 'machine.setForBot', { botId, machineId }, readPickBot);
export const machineOfThread = (bridge: MajarraBridge, threadId: string) => call(bridge, 'machine.ofThread', { threadId }, readPickThread);
export const setMachineForThread = (bridge: MajarraBridge, threadId: string, machineId: string | null) =>
  call(bridge, 'machine.setForThread', { threadId, machineId }, readPickThread);
