import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { leashed, waitForExit } from '../../src/index.js';

/** True while a process runs; one that ended and was not collected yet does not count. */
const alive = (pid: number): boolean => {
  const state = spawnSync('ps', ['-o', 'stat=', '-p', String(pid)], { encoding: 'utf8' }).stdout.trim();
  return state !== '' && !state.startsWith('Z');
};

describe.skipIf(process.platform === 'win32')('the leash on a program that runs elsewhere', () => {
  let dir: string;
  let child: ChildProcess | undefined;
  beforeEach(() => {
    dir = mkdtempSync(path.join(tmpdir(), 'majarra-leash-'));
  });
  afterEach(() => {
    child?.kill('SIGKILL');
    rmSync(dir, { recursive: true, force: true });
  });

  function start(shell: string, script: string, options: { stdin?: string; env?: NodeJS.ProcessEnv } = {}): { child: ChildProcess; out: () => string } {
    const { args } = leashed('/bin/sh', ['-c', script, 'sh'], Buffer.byteLength(options.stdin ?? ''));
    const started = spawn(shell, args, { cwd: dir, stdio: ['pipe', 'pipe', 'inherit'], env: options.env ?? process.env, detached: true });
    child = started;
    let text = '';
    started.stdout.on('data', (d: Buffer) => (text += d.toString()));
    if (options.stdin !== undefined) started.stdin.write(options.stdin);
    return { child: started, out: () => text };
  }
  const pidIn = (file: string): number => Number(readFileSync(path.join(dir, file), 'utf8'));
  const written = (file: string) => vi.waitFor(() => expect(readFileSync(path.join(dir, file), 'utf8')).toMatch(/^\d+\n$/), { timeout: 5_000 });

  const shells = ['/bin/dash', '/bin/bash', '/bin/ash', '/bin/zsh'].filter((s) => existsSync(s));
  describe.each(shells)('with %s', (shell) => {
    it('ends its group when stdin closes', async () => {
      const run = start(shell, 'trap "" TERM HUP; echo $$ > a; sleep 300 & echo $! > b; wait');
      await written('b');
      expect(alive(pidIn('a'))).toBe(true);
      run.child.stdin?.end();
      await waitForExit(run.child, 2_000);
      expect(run.child.exitCode).not.toBeNull();
      expect([alive(pidIn('a')), alive(pidIn('b'))]).toEqual([false, false]);
    });

    it('ends its group when stdin closes at once', async () => {
      const run = start(shell, 'echo $$ > a; sleep 300');
      run.child.stdin?.end();
      await waitForExit(run.child, 2_000);
      expect(run.child.exitCode).not.toBeNull();
      if (existsSync(path.join(dir, 'a')) && readFileSync(path.join(dir, 'a'), 'utf8') !== '') expect(alive(pidIn('a'))).toBe(false);
    });

    it('gives back the code and leaves nothing running when the program ends by itself', async () => {
      const run = start(shell, 'sleep 300 & echo $! > b; echo done; exit 7');
      await waitForExit(run.child, 3_000);
      expect(run.child.exitCode).toBe(7);
      expect(run.out()).toBe('done\n');
      await vi.waitFor(() => expect(alive(pidIn('b'))).toBe(false));
    });

    it('the program reads nothing from the line that holds it', async () => {
      const run = start(shell, 'cat; echo end');
      await waitForExit(run.child, 3_000);
      expect(run.out()).toBe('end\n');
    });

    it('passes on the text it was given, line breaks and quotes included, and can still be stopped', async () => {
      const text = 'A="1"\n$HOME `id` \\n é\n\n';
      const run = start(shell, 'cat; echo "|"; echo $$ > a; sleep 300', { stdin: text });
      await written('a');
      await vi.waitFor(() => expect(run.out()).toBe(`${text}|\n`));
      run.child.stdin?.end();
      await waitForExit(run.child, 2_000);
      expect(alive(pidIn('a'))).toBe(false);
    });

    it('does not run the program on half of the text', async () => {
      const { args } = leashed('/bin/sh', ['-c', 'echo ran'], 100);
      const started = spawn(shell, args, { cwd: dir, stdio: ['pipe', 'pipe', 'inherit'] });
      child = started;
      let text = '';
      started.stdout.on('data', (d: Buffer) => (text += d.toString()));
      started.stdin.end('half');
      await waitForExit(started, 3_000);
      expect([started.exitCode, text]).toEqual([125, '']);
    });
  });

  it('works on a machine without setsid', async () => {
    const bin = path.join(dir, 'bin');
    mkdirSync(bin);
    for (const tool of ['sleep', 'cat', 'head', 'wc']) symlinkSync(spawnSync('/bin/sh', ['-c', `command -v ${tool}`], { encoding: 'utf8' }).stdout.trim(), path.join(bin, tool));
    const env = { PATH: bin };
    const run = start('/bin/sh', 'echo $$ > a; sleep 300 & echo $! > b; wait', { env });
    await written('b');
    run.child.stdin?.end();
    await waitForExit(run.child, 2_000);
    expect([alive(pidIn('a')), alive(pidIn('b'))]).toEqual([false, false]);
    const ends = start('/bin/sh', 'exit 3', { env });
    await waitForExit(ends.child, 2_000);
    expect(ends.child.exitCode).toBe(3);
  });
});
