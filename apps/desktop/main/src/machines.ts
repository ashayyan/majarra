import { statSync } from 'node:fs';
import {
  MachineStoreError,
  checkMachine,
  listWslDistros,
  machineTerminal,
  type MachineStore,
  type ResolveClaudeDeps,
  type TerminalShell,
} from '@majarra/core';
import { LOCAL_MACHINE_ID, type Machine, type MachineChannel, type MachineCheck, type MachineDraft } from '@majarra/shared';
import type { AuditForIpc } from './handlers.js';
import { MachineRuleError, NotFoundError, type IpcHandlers } from './ipc-router.js';

/**
 * Machines (owner, 2026-12-19) for the window: where a bot or a chat works. Only the person adds,
 * removes or picks a machine; nothing here is on the MCP bridge. Main judges every path: a key
 * file must be a file on this PC (only its existence is checked, it is never opened).
 */
export interface MachinesForIpc {
  list(): Machine[];
  add(draft: MachineDraft): Machine;
  remove(id: string): boolean;
  check(id: string): Promise<MachineCheck>;
  wslDistros(): Promise<{ available: boolean; distros: string[] }>;
  ofBot(botId: string): string | null;
  setForBot(botId: string, machineId: string | null): string | null;
  ofThread(threadId: string): string | null;
  setForThread(threadId: string, machineId: string | null): string | null;
}

export interface MachinesOptions {
  readonly store: MachineStore;
  readonly resolveDeps: () => ResolveClaudeDeps;
  readonly platform?: NodeJS.Platform;
  /** Tests pass their own. */
  readonly isFile?: (path: string) => boolean;
  readonly check?: typeof checkMachine;
  readonly wslDistros?: () => Promise<{ available: boolean; distros: string[] }>;
}

const fileThere = (path: string): boolean => {
  try {
    return statSync(path).isFile();
  } catch {
    return false;
  }
};

/** Store refusals become IPC codes. */
function storeCall<T>(fn: () => T): T {
  try {
    return fn();
  } catch (error) {
    if (error instanceof MachineStoreError) {
      if (error.code === 'MACHINE_LIMIT') throw new MachineRuleError('MACHINE_LIMIT');
      if (error.code !== 'MACHINE_INVALID') throw new NotFoundError();
    }
    throw error;
  }
}

export function createMachines(options: MachinesOptions): MachinesForIpc {
  const { store } = options;
  const isFile = options.isFile ?? fileThere;
  const check = options.check ?? checkMachine;
  return {
    list: () => store.list(),
    add: (draft) => {
      if (draft.kind === 'ssh' && draft.keyFile !== null && !isFile(draft.keyFile)) throw new MachineRuleError('MACHINE_KEY_FILE');
      return storeCall(() => store.add(draft));
    },
    remove: (id) => store.remove(id),
    check: async (id) => {
      if (id === LOCAL_MACHINE_ID) return check(null, { resolveDeps: options.resolveDeps() });
      const machine = store.get(id);
      if (!machine) throw new NotFoundError();
      return check(machine, { resolveDeps: options.resolveDeps() });
    },
    wslDistros: options.wslDistros ?? (() => listWslDistros(options.platform ?? process.platform)),
    ofBot: (botId) => store.ofBot(botId),
    setForBot: (botId, machineId) => storeCall(() => store.setForBot(botId, machineId)),
    ofThread: (threadId) => store.ofThread(threadId),
    setForThread: (threadId, machineId) => storeCall(() => store.setForThread(threadId, machineId)),
  };
}

/** The chat's shell on its machine for the terminal (P7-B6); undefined: this PC's own shell. */
export function machineShellFor(store: MachineStore): (threadId: string, cwd: string) => TerminalShell | undefined {
  return (threadId, cwd) => {
    const machine = store.machineOf(threadId);
    if (machine === null) return undefined;
    const cmd = machineTerminal(machine, cwd);
    return { file: cmd.command, args: cmd.args };
  };
}

const nameOf = (m: MachinesForIpc, id: string | null): string => (id === null ? 'this PC' : (m.list().find((x) => x.id === id)?.name ?? 'a machine'));

export function machineHandlers(
  machines: MachinesForIpc | undefined,
  audit: AuditForIpc | undefined,
  notYet: (channel: string) => () => Promise<never>,
): Pick<IpcHandlers, MachineChannel> {
  if (!machines) {
    const channels: MachineChannel[] = [
      'machine.list',
      'machine.add',
      'machine.remove',
      'machine.check',
      'machine.wslDistros',
      'machine.ofBot',
      'machine.setForBot',
      'machine.ofThread',
      'machine.setForThread',
    ];
    return Object.fromEntries(channels.map((c) => [c, notYet(c)])) as unknown as Pick<IpcHandlers, MachineChannel>;
  }
  return {
    'machine.list': async () => ({ machines: machines.list() }),
    'machine.add': async ({ draft }) => machines.add(draft),
    'machine.remove': async ({ id }) => {
      if (!machines.remove(id)) throw new NotFoundError();
      return { machines: machines.list() };
    },
    'machine.check': async ({ id }) => machines.check(id),
    'machine.wslDistros': async () => machines.wslDistros(),
    'machine.ofBot': async ({ botId }) => ({ botId, machineId: machines.ofBot(botId) }),
    'machine.setForBot': async ({ botId, machineId }) => {
      const kept = machines.setForBot(botId, machineId);
      audit?.record({ kind: 'bot_change', botId, summary: `Works on: ${nameOf(machines, kept)}` });
      return { botId, machineId: kept };
    },
    'machine.ofThread': async ({ threadId }) => ({ threadId, machineId: machines.ofThread(threadId) }),
    'machine.setForThread': async ({ threadId, machineId }) => ({ threadId, machineId: machines.setForThread(threadId, machineId) }),
  };
}
