import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { Machine } from '@majarra/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MachineExec } from '../../src/machines/machine-exec.js';
import { onThisComputer } from './on-this-computer.js';

const alive = (pid: number): boolean => {
  const state = spawnSync('ps', ['-o', 'stat=', '-p', String(pid)], { encoding: 'utf8' }).stdout.trim();
  return state !== '' && !state.startsWith('Z');
};

describe.skipIf(process.platform === 'win32')('a program started on a machine', () => {
  let dir: string;
  let machines: Record<string, Machine>;
  let exec: MachineExec;
  beforeEach(() => {
    dir = mkdtempSync(path.join(tmpdir(), 'majarra-exec-'));
    const base = { name: 'x', createdAt: '2026-12-24T00:00:00.000Z' };
    machines = {
      server: { ...base, id: 'server', kind: 'ssh', host: 'example.com', port: 22, user: 'me', keyFile: null, os: 'linux', workdir: dir },
      box: { ...base, id: 'box', kind: 'docker', container: 'web', context: null, workdir: dir },
      wsl: { ...base, id: 'wsl', kind: 'wsl', distro: 'Ubuntu' },
      windows: { ...base, id: 'windows', kind: 'ssh', host: 'example.com', port: 22, user: 'me', keyFile: null, os: 'windows', workdir: 'C:\\' },
    };
    exec = new MachineExec({ machine: (id) => machines[id], spawn: onThisComputer() });
  });
  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  const ODD = ['a b', '$HOME', '`id`', '$(id)', "it's", '"x"', 'a;b', '*', '\\', '', 'line\nbreak', '-n', '&&', '| sh', 'سلام'];

  it.each(['server', 'box', 'wsl'])('argv reaches the machine without a second shell reading it: %s', async (id) => {
    const { code, stdout, stderr } = await exec.run(id, ['printf', '[%s]', ...ODD]);
    expect({ code, stdout, stderr }).toEqual({ code: 0, stdout: ODD.map((a) => `[${a}]`).join(''), stderr: '' });
  });

  it.each(['server', 'box', 'wsl'])('works in the folder it is given: %s', async (id) => {
    const there = path.join(dir, "o'dd $x");
    mkdirSync(there);
    expect((await exec.run(id, ['pwd'], { cwd: there })).stdout).toBe(`${there}\n`);
  });

  it('gives the program its text, the code and both streams', async () => {
    const text = 'A="1"\n$HOME é\n\n';
    expect(await exec.run('server', ['sh', '-c', 'cat; echo no >&2; exit 3'], { stdin: text })).toEqual({ code: 3, stdout: text, stderr: 'no\n', ended: 'exit' });
  });

  it('ends the program there at the time limit and on Stop', async () => {
    const pid = async (file: string): Promise<number> => {
      await vi.waitFor(() => expect(readFileSync(path.join(dir, file), 'utf8')).toMatch(/^\d+\n$/), { timeout: 5_000 });
      return Number(readFileSync(path.join(dir, file), 'utf8'));
    };
    const late = await exec.run('server', ['sh', '-c', 'echo $$ > late; sleep 300'], { timeoutMs: 1_000 });
    expect([late.code, late.ended]).toEqual([null, 'timeout']);
    expect(alive(await pid('late'))).toBe(false);

    const stop = new AbortController();
    const running = exec.run('box', ['sh', '-c', 'echo $$ > stopped; sleep 300'], { signal: stop.signal });
    const there = await pid('stopped');
    stop.abort();
    expect((await running).ended).toBe('cancelled');
    await vi.waitFor(() => expect(alive(there)).toBe(false));
    expect((await exec.run('box', ['touch', 'after'], { signal: stop.signal })).ended).toBe('cancelled');
    expect(existsSync(path.join(dir, 'after'))).toBe(false);
  });

  it('the line to the machine gets no key and no sign-in from Majarra', async () => {
    vi.stubEnv('ANTHROPIC_API_KEY', 'fake-key-1');
    try {
      const seen: (NodeJS.ProcessEnv | undefined)[] = [];
      const here = onThisComputer();
      const spy = ((c: string, a: string[], o: { env?: NodeJS.ProcessEnv }) => (seen.push(o.env), here(c, a, o))) as typeof spawn;
      await new MachineExec({ machine: (id) => machines[id], spawn: spy }).run('server', ['true']);
      expect(seen).toHaveLength(1);
      expect(seen[0]).toHaveProperty('PATH');
      expect(seen[0]).not.toHaveProperty('ANTHROPIC_API_KEY');
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it('stops a program that prints more than was asked for', async () => {
    const { code, ended, stdout } = await exec.run('server', ['yes'], { maxBytes: 10_000 });
    expect([code, ended, stdout.length]).toEqual([null, 'too_long', 10_000]);
  });

  it('does not start on a machine that is gone, on a Windows server, or without its program', async () => {
    const none = { code: null, stdout: '', stderr: '', ended: 'not_started' };
    expect(await exec.run('nowhere', ['ls'])).toEqual(none);
    expect(await exec.run('windows', ['ls'])).toEqual(none);
    expect(await exec.run('server', [])).toEqual(none);
    expect(await exec.run('server', ['ls', 'a\u0000b'])).toEqual(none);
    expect(await exec.run('server', ['ls'], { cwd: 'relative' })).toEqual(none);
    const gone = new MachineExec({ machine: (id) => machines[id], spawn: ((_c: string, _a: string[], o: object) => spawn('/no/such/ssh', [], o)) as typeof spawn });
    expect(await gone.run('server', ['ls'])).toEqual(none);
    expect((await exec.run('server', ['/no/such/program'])).code).toBe(127);
  });
});
