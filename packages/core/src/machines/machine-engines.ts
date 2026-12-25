import type { EngineEvent, EngineInput, Machine } from '@majarra/shared';
import type { EngineAdapter, EngineRunRequest, EngineWarmRequest } from '../engines/types.js';
import { machineCwd, machineLaunch, runsPrograms, type MachineCommand } from './machine-command.js';

/**
 * Machines (owner, 2026-12-19): a CLI engine that starts its CLI on another machine. The engine
 * keeps everything else (its protocol, approvals, cancel); only the process it spawns and the
 * folder it names in its protocol change. The CLI must be installed and signed in on that machine
 * by the person: Majarra never copies a token there.
 */
export interface EngineLauncher {
  /** The machine's id, for logs. */
  readonly machineId: string;
  /** The local command that starts `program args…` there, working in (this PC's) `localCwd`. */
  launch(program: string, args: readonly string[], localCwd: string | undefined): MachineCommand;
  /** The folder the CLI works in there, as that machine names it. */
  cwd(localCwd: string | undefined): string;
}

export function launcherFor(machine: Machine): EngineLauncher {
  return {
    machineId: machine.id,
    launch: (program, args, localCwd) => machineLaunch(machine, program, args, localCwd),
    cwd: (localCwd) => machineCwd(machine, localCwd) ?? '/',
  };
}

export interface MachineEnginesOptions {
  /** The engines on this PC. */
  readonly local: EngineAdapter;
  /** The same engines, each starting its CLI through `launcher`. Built once per machine. */
  readonly build: (launcher: EngineLauncher, machine: Machine) => EngineAdapter;
  /** Where a chat's turns run (its own pick, else its bot's); null: this PC. */
  readonly machineOf: (threadId: string) => Machine | null;
  readonly log?: (entry: { event: string; machine: string; kind: string }) => void;
}

/** Each turn goes to the engines of its chat's machine; a machine whose fields changed gets new ones. */
export class MachineEngines implements EngineAdapter {
  readonly id: string;
  readonly #o: MachineEnginesOptions;
  readonly #built = new Map<string, { key: string; engine: EngineAdapter }>();
  readonly #runs = new Map<string, EngineAdapter>();

  constructor(options: MachineEnginesOptions) {
    this.#o = options;
    this.id = options.local.id;
    if (options.local.engineIdFor) {
      const local = options.local;
      this.engineIdFor = (engine) => (local.engineIdFor as NonNullable<EngineAdapter['engineIdFor']>)(engine);
    }
  }

  engineIdFor?: (engine: string | undefined) => string;

  detect(): ReturnType<EngineAdapter['detect']> {
    return this.#o.local.detect();
  }

  #machineOf(threadId: string): Machine | null {
    try {
      return this.#o.machineOf(threadId);
    } catch {
      return null;
    }
  }

  #engineFor(machine: Machine | null): EngineAdapter {
    if (machine === null) return this.#o.local;
    const key = JSON.stringify(machine);
    const had = this.#built.get(machine.id);
    if (had?.key === key) return had.engine;
    // The person changed the machine: the old engines finish what they run, then close.
    if (had) void had.engine.closeAll?.();
    const engine = this.#o.build(launcherFor(machine), machine);
    this.#built.set(machine.id, { key, engine });
    this.#o.log?.({ event: 'machine-engines', machine: machine.id, kind: machine.kind });
    return engine;
  }

  async *start(request: EngineRunRequest, signal: AbortSignal): AsyncGenerator<EngineEvent> {
    const machine = this.#machineOf(request.threadId);
    if (machine !== null && !runsPrograms(machine)) {
      yield {
        type: 'error',
        runId: request.runId,
        seq: 0,
        code: 'ENGINE_CRASHED',
        message: 'This machine cannot run a bot yet (a Windows server over SSH)',
        retryable: false,
      };
      return;
    }
    const engine = this.#engineFor(machine);
    this.#runs.set(request.runId, engine);
    try {
      yield* engine.start(request, signal);
    } finally {
      if (this.#runs.get(request.runId) === engine) this.#runs.delete(request.runId);
    }
  }

  send(runId: string, input: EngineInput): Promise<void> {
    return (this.#runs.get(runId) ?? this.#o.local).send(runId, input);
  }

  async prewarm(request: EngineWarmRequest): Promise<boolean> {
    const machine = this.#machineOf(request.threadId);
    if (machine !== null && !runsPrograms(machine)) return false;
    const engine = this.#engineFor(machine);
    return engine.prewarm ? engine.prewarm(request) : false;
  }

  /** The chat may have run on another machine before, so every one is told. */
  async forgetThread(threadId: string): Promise<void> {
    await Promise.allSettled(this.#all().map((e) => e.forgetThread?.(threadId)));
  }

  #all(): EngineAdapter[] {
    return [this.#o.local, ...[...this.#built.values()].map((b) => b.engine)];
  }

  async closeAll(): Promise<void> {
    const all = this.#all();
    this.#built.clear();
    await Promise.all(all.map((e) => e.closeAll?.()));
  }
}
