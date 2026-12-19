/**
 * Machines (2026-12-19): each turn goes to the engines of its chat's machine, and a CLI engine
 * starts its CLI through the machine's launcher.
 */
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { EngineEvent, Machine } from '@majarra/shared';
import type { EngineAdapter, EngineRunRequest } from '../../src/engines/types.js';
import { MachineEngines, launcherFor, type EngineLauncher } from '../../src/machines/machine-engines.js';
import { POSIX_RUN } from '../../src/machines/machine-command.js';
import { collect } from '../contract/engine-contract.js';
import { REPLAY, closeReplayAdapters, replayAdapter } from '../claude/replay.js';

const AT = '2026-12-19T10:00:00.000Z';
const W = '11111111-2222-4333-8444-555555555555';
const S = '11111111-2222-4333-8444-666666666666';
const wsl: Machine = { id: W, name: 'Ubuntu', createdAt: AT, kind: 'wsl', distro: 'Ubuntu' };
const winSsh: Machine = { id: S, name: 'Win', createdAt: AT, kind: 'ssh', host: 'h', port: 22, user: 'u', keyFile: null, os: 'windows', workdir: 'C:\\w' };

function fakeEngine(name: string, seen: string[]): EngineAdapter {
  return {
    id: 'router',
    detect: () => Promise.resolve({ state: 'ready' }),
    async *start(request: EngineRunRequest): AsyncGenerator<EngineEvent> {
      seen.push(`${name}:${request.threadId}`);
      yield { type: 'result', runId: request.runId, seq: 0, status: 'completed' };
    },
    send: () => Promise.resolve(),
    closeAll: () => {
      seen.push(`${name}:closed`);
      return Promise.resolve();
    },
    engineIdFor: (e) => e ?? 'claude',
  };
}

const run = async (engine: EngineAdapter, threadId: string): Promise<EngineEvent[]> => {
  const events: EngineEvent[] = [];
  for await (const e of engine.start({ runId: `r-${threadId}-${String(Math.random())}`, threadId, prompt: 'hi' }, new AbortController().signal)) events.push(e);
  return events;
};

describe('MachineEngines', () => {
  it('runs each chat on its machine and builds one set of engines per machine', async () => {
    const seen: string[] = [];
    const where = new Map<string, Machine | null>([['a', null], ['b', wsl], ['c', wsl]]);
    const launchers: EngineLauncher[] = [];
    const engines = new MachineEngines({
      local: fakeEngine('local', seen),
      build: (launcher, machine) => {
        launchers.push(launcher);
        return fakeEngine(machine.name, seen);
      },
      machineOf: (t) => where.get(t) ?? null,
    });
    await run(engines, 'a');
    await run(engines, 'b');
    await run(engines, 'c');
    expect(seen).toEqual(['local:a', 'Ubuntu:b', 'Ubuntu:c']);
    expect(launchers).toHaveLength(1);
    expect(launchers[0]?.cwd('C:\\Users\\me')).toBe('/mnt/c/Users/me');
    expect(engines.engineIdFor?.('codex')).toBe('codex');
    // The person renamed the machine: new engines, the old ones close.
    where.set('b', { ...wsl, distro: 'Debian' } as Machine);
    await run(engines, 'b');
    expect(seen.slice(3)).toEqual(['Ubuntu:closed', 'Ubuntu:b']);
    await engines.closeAll();
    expect(seen).toContain('local:closed');
  });

  it('a Windows server over SSH ends the turn with an error instead of starting anything', async () => {
    const seen: string[] = [];
    const engines = new MachineEngines({ local: fakeEngine('local', seen), build: () => fakeEngine('x', seen), machineOf: () => winSsh });
    const events = await run(engines, 'a');
    expect(events).toMatchObject([{ type: 'error', code: 'ENGINE_CRASHED', retryable: false }]);
    expect(seen).toEqual([]);
  });

  it('falls back to this PC when the lookup fails', async () => {
    const seen: string[] = [];
    const engines = new MachineEngines({
      local: fakeEngine('local', seen),
      build: () => fakeEngine('x', seen),
      machineOf: () => {
        throw new Error('db closed');
      },
    });
    await run(engines, 'a');
    expect(seen).toEqual(['local:a']);
  });
});

describe('ClaudeAdapter with a launcher', () => {
  let dir = '';
  beforeEach(() => {
    dir = realpathSync(mkdtempSync(join(tmpdir(), 'majarra-machine-')));
  });
  afterEach(async () => {
    await closeReplayAdapters();
    rmSync(dir, { recursive: true, force: true });
  });

  it('starts `claude` through the launcher, in the folder the launcher names', async () => {
    const there = join(dir, 'there');
    mkdirSync(there);
    const argvLog = join(dir, 'argv.jsonl');
    const calls: { program: string; cwd: string | undefined }[] = [];
    // A stand-in machine: this computer's own sh, with the replay script as its `claude`.
    const launcher: EngineLauncher = {
      machineId: 'test',
      launch: (program, args, cwd) => {
        calls.push({ program, cwd });
        return { command: 'sh', args: ['-c', POSIX_RUN, there, process.execPath, REPLAY, ...args] };
      },
      cwd: () => there,
    };
    const engine = replayAdapter({ cwd: () => join(dir, 'here'), env: { MAJARRA_REPLAY_ARGV_LOG: argvLog }, launcher });
    const events = await collect(engine, 'echo one', { threadId: 't1' });
    expect(events.at(-1)?.type).toBe('result');
    expect(calls).toEqual([{ program: 'claude', cwd: join(dir, 'here') }]);
    const spawned = readFileSync(argvLog, 'utf8').trim().split('\n').map((l) => JSON.parse(l) as { cwd: string });
    // Windows runners name the temp folder by its 8.3 short name; compare the real long paths.
    expect(spawned.map((s) => realpathSync.native(s.cwd))).toEqual([realpathSync.native(there)]);
  });

  it('launcherFor builds the machine command', () => {
    expect(launcherFor(wsl).launch('claude', ['-p'], 'C:\\x')).toEqual({
      command: 'wsl.exe',
      args: ['-d', 'Ubuntu', '--exec', 'sh', '-lc', POSIX_RUN, '/mnt/c/x', 'claude', '-p'],
    });
  });
});

describe('CLI engines on a machine', () => {
  it('Codex and ACP agents are taken by their plain name there, never looked up on this PC', async () => {
    const { createCodexBotEngine } = await import('../../src/engines/codex/bot-engine.js');
    const { createAcpBotEngine } = await import('../../src/engines/acp/bot-engine.js');
    const deps = {
      platform: 'win32' as const,
      env: { PATH: 'C:\\bin' },
      homedir: 'C:\\Users\\me',
      isFile: (): boolean => {
        throw new Error('looked on this PC');
      },
      readText: (): string | null => null,
    };
    const launcher = launcherFor(wsl);
    expect(() => createCodexBotEngine({ resolveDeps: deps, cwd: 'C:\\work', launcher })).not.toThrow();
    expect(() => createAcpBotEngine('opencode', { resolveDeps: deps, cwd: 'C:\\work', launcher })).not.toThrow();
  });
});
