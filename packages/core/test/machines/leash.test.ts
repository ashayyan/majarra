import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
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
    for (const file of ['a', 'b', 'c', 's', 'g', 'e', 'other']) {
      if (existsSync(path.join(dir, file)) && pidIn(file) > 1 && alive(pidIn(file))) process.kill(pidIn(file), 'SIGKILL');
    }
    rmSync(dir, { recursive: true, force: true });
  });

  function start(shell: string, script: string, options: { stdin?: string; env?: NodeJS.ProcessEnv; proc?: false } = {}): { child: ChildProcess; out: () => string } {
    const held = leashed('/bin/sh', ['-c', script, 'sh'], Buffer.byteLength(options.stdin ?? ''));
    // Without /proc, as on macOS, it asks `ps`.
    const args = options.proc === false ? held.args.map((a) => a.replaceAll('/proc/self', '/no-proc/self')) : held.args;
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

    /** A session of its own, a group of its own, and one that lost its parent and its environment. */
    const AWAY = 'setsid sh -c "echo \\$\\$ > s; exec sleep 300" & (set -m; sleep 300 & echo $! > g); (env -i /bin/sleep 300 & echo $! > e)';
    const away = async (): Promise<number[]> => {
      await Promise.all(['s', 'g', 'e'].map(written));
      return ['s', 'g', 'e'].map(pidIn);
    };

    it('ends what left its group when stdin closes', async () => {
      const run = start(shell, `${AWAY}; echo $$ > a; wait; sleep 300`);
      await written('a');
      const pids = await away();
      expect(pids.map(alive)).toEqual([true, true, true]);
      run.child.stdin?.end();
      await waitForExit(run.child, 3_000);
      expect([pidIn('a'), ...pids].map(alive)).toEqual([false, false, false, false]);
    });

    it('ends what left its group when the program ends by itself', async () => {
      const run = start(shell, `${AWAY}; while ! [ -s s ]; do sleep 0.01; done; exit 5`);
      await waitForExit(run.child, 5_000);
      expect(run.child.exitCode).toBe(5);
      expect((await away()).map(alive)).toEqual([false, false, false]);
    });

    it('without /proc it still ends a session of its own when stdin closes', async () => {
      const run = start(shell, `${AWAY}; echo $$ > a; wait; sleep 300`, { proc: false });
      await written('a');
      const pids = await away();
      run.child.stdin?.end();
      await waitForExit(run.child, 3_000);
      expect([pidIn('a'), pids[0]].map((p) => alive(p ?? 0))).toEqual([false, false]);
    });

    it('leaves the processes of others alone', async () => {
      const other = spawn('sleep', ['300'], { detached: true, stdio: 'ignore' });
      const sibling = start(shell, 'echo $$ > other; sleep 300');
      await written('other');
      const run = start(shell, 'echo $$ > a; sleep 300');
      await written('a');
      run.child.stdin?.end();
      await waitForExit(run.child, 3_000);
      expect([alive(other.pid ?? 0), alive(pidIn('other'))]).toEqual([true, true]);
      other.kill('SIGKILL');
      sibling.child.stdin?.end();
      await waitForExit(sibling.child, 3_000);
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

  it('on macOS it reads the mark from ps', async () => {
    // ps -E there prints each program with its environment behind it.
    const bin = path.join(dir, 'bin');
    mkdirSync(bin);
    const real = spawnSync('/bin/sh', ['-c', 'command -v ps'], { encoding: 'utf8' }).stdout.trim();
    writeFileSync(
      path.join(bin, 'ps'),
      `#!/bin/sh
case "$*" in
  *-E*) for p in /proc/[0-9]*; do printf '%6s %s %s\\n' "\${p#/proc/}" "$(tr '\\0' ' ' <$p/cmdline)" "$(tr '\\0' ' ' <$p/environ)"; done 2>/dev/null ;;
  *) exec ${real} "$@" ;;
esac
`,
      { mode: 0o755 },
    );
    const run = start('/bin/sh', 'setsid sh -c "echo \\$\\$ > s; exec sleep 300" & while ! [ -s s ]; do sleep 0.01; done; exit 5', {
      env: { ...process.env, PATH: `${bin}:${process.env['PATH'] ?? ''}` },
      proc: false,
    });
    await waitForExit(run.child, 10_000);
    expect(run.child.exitCode).toBe(5);
    expect(alive(pidIn('s'))).toBe(false);
  });

  it('works on a machine without setsid', async () => {
    const bin = path.join(dir, 'bin');
    mkdirSync(bin);
    for (const tool of ['sleep', 'cat', 'head', 'wc', 'ps', 'awk']) symlinkSync(spawnSync('/bin/sh', ['-c', `command -v ${tool}`], { encoding: 'utf8' }).stdout.trim(), path.join(bin, tool));
    const env = { PATH: bin };
    const run = start('/bin/sh', 'echo $$ > a; sleep 300 & echo $! > b; wait', { env, proc: false });
    await written('b');
    run.child.stdin?.end();
    await waitForExit(run.child, 2_000);
    expect([alive(pidIn('a')), alive(pidIn('b'))]).toEqual([false, false]);
    const ends = start('/bin/sh', 'sleep 300 & echo $! > c; exit 3', { env, proc: false });
    await waitForExit(ends.child, 2_000);
    expect(ends.child.exitCode).toBe(3);
    expect(alive(pidIn('c'))).toBe(false);
  });
});
