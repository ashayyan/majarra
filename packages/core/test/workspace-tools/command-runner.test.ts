import { spawnSync, type spawn } from 'node:child_process';
import { EventEmitter } from 'node:events';
import { existsSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { PassThrough } from 'node:stream';
import { setFlagsFromString } from 'node:v8';
import { runInNewContext } from 'node:vm';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { COMMAND_INPUT, COMMAND_KEEP_BYTES, CommandRunner, commandText, MachineUnsupportedError, POSIX_RUN, type CommandResult, type EngineLauncher } from '../../src/index.js';

/**
 * Memory in use once the garbage is gone: counted before that, a busy machine looks like a leak.
 * Buffers found to be garbage are given back beside the program, and a second collection waits for that.
 */
function keptMemory(): number {
  setFlagsFromString('--expose-gc');
  const gc = runInNewContext('gc') as () => void;
  gc();
  gc();
  const { arrayBuffers, heapUsed } = process.memoryUsage();
  return arrayBuffers + heapUsed;
}

const alive = (pid: number): boolean => {
  const state = spawnSync('ps', ['-o', 'stat=', '-p', String(pid)], { encoding: 'utf8' }).stdout.trim();
  return state !== '' && !state.startsWith('Z');
};
const never = (): AbortSignal => new AbortController().signal;

let dir: string;
beforeEach(() => {
  dir = realpathSync(mkdtempSync(path.join(tmpdir(), 'majarra-command-')));
});
afterEach(() => {
  for (const file of ['a', 'b', 's', 'g', 'e']) {
    if (existsSync(path.join(dir, file)) && pidIn(file) > 1 && process.platform !== 'win32' && alive(pidIn(file))) process.kill(pidIn(file), 'SIGKILL');
  }
  rmSync(dir, { recursive: true, force: true, maxRetries: 3 });
});
const pidIn = (file: string): number => Number(readFileSync(path.join(dir, file), 'utf8'));
const written = (file: string) => vi.waitFor(() => expect(readFileSync(path.join(dir, file), 'utf8')).toMatch(/^\d+\n$/), { timeout: 5_000 });

describe('what the tool takes', () => {
  it('needs a command and keeps the time limit under ten minutes', () => {
    expect(COMMAND_INPUT.safeParse({ command: 'ls' }).success).toBe(true);
    expect(COMMAND_INPUT.safeParse({ command: '' }).success).toBe(false);
    expect(COMMAND_INPUT.safeParse({ command: 'ls', timeout_ms: 600_001 }).success).toBe(false);
    expect(COMMAND_INPUT.safeParse({ command: 'ls', cwd: '/' }).success).toBe(false);
  });
});

describe.skipIf(process.platform === 'win32')('commands on this PC', () => {
  const runner = () => new CommandRunner({ cwdFor: () => dir, machineFor: () => null });

  it('gives back what was printed and the code', async () => {
    expect(await runner().run('t', 'echo out; echo err >&2; exit 3', 5_000, never())).toEqual({ code: 3, ended: 'exit', stdout: 'out\n', stderr: 'err\n', droppedBytes: 0 });
  });

  it("runs in the chat's git copy when it has one", async () => {
    const copy = path.join(dir, 'copy');
    spawnSync('mkdir', [copy]);
    const r = new CommandRunner({ cwdFor: (id) => (id === 'with-copy' ? copy : dir), machineFor: () => null });
    expect((await r.run('with-copy', 'pwd', 5_000, never())).stdout).toBe(`${copy}\n`);
    expect((await r.run('other', 'pwd', 5_000, never())).stdout).toBe(`${dir}\n`);
  });

  it('cancel mid-command kills the child and its grandchild within a second', async () => {
    const controller = new AbortController();
    const running = runner().run('t', 'echo started; echo $$ > a; (sleep 300 & echo $! > b; wait)', 60_000, controller.signal);
    await written('b');
    const at = Date.now();
    controller.abort();
    const out = await running;
    expect(Date.now() - at).toBeLessThan(1_000);
    expect(out).toMatchObject({ ended: 'cancelled', stdout: 'started\n' });
    expect([alive(pidIn('a')), alive(pidIn('b'))]).toEqual([false, false]);
  });

  it('a child that ignores SIGTERM is killed', async () => {
    const controller = new AbortController();
    const running = runner().run('t', 'trap "" TERM INT HUP; echo $$ > a; while :; do sleep 0.1; done', 60_000, controller.signal);
    await written('a');
    controller.abort();
    expect((await running).ended).toBe('cancelled');
    expect(alive(pidIn('a'))).toBe(false);
  });

  it('endless output keeps memory bounded and keeps the first and last part', async () => {
    const before = keptMemory();
    const out = await runner().run('t', 'echo FIRST; head -c 200000000 /dev/zero | tr "\\0" x; echo; echo LAST', 60_000, never());
    expect(keptMemory() - before).toBeLessThan(10_000_000);
    expect(out.ended).toBe('exit');
    expect(out.stdout.startsWith('FIRST\nxxx')).toBe(true);
    expect(out.stdout.endsWith('x\nLAST\n')).toBe(true);
    expect(out.droppedBytes).toBe(200_000_012 - COMMAND_KEEP_BYTES);
    expect(out.stdout.length).toBeLessThan(COMMAND_KEEP_BYTES + 200);
    expect(out.stdout).toContain('bytes left out');
  });

  it('a command that prints for ever ends on cancel with no late output', async () => {
    const controller = new AbortController();
    let chunks = 0;
    const running = runner().run('t', 'yes', 60_000, controller.signal, () => (chunks += 1));
    await vi.waitFor(() => expect(chunks).toBeGreaterThan(1));
    const at = Date.now();
    controller.abort();
    expect((await running).ended).toBe('cancelled');
    expect(Date.now() - at).toBeLessThan(1_000);
    const seen = chunks;
    await new Promise((r) => setTimeout(r, 100));
    expect(chunks).toBe(seen);
  });

  it('passes output on while the command runs, never half a letter', async () => {
    const got: string[] = [];
    const out = await runner().run('t', "printf 'a\\303'; sleep 0.2; printf '\\251b'", 5_000, never(), (s) => got.push(s));
    expect(got.join('')).toBe('aéb');
    expect(got.join('')).not.toContain('\ufffd');
    expect(out.stdout).toBe('aéb');
  });

  it('passes on a flood as a few short pieces a second, the newest text last', async () => {
    const got: string[] = [];
    const out = await runner().run('t', 'yes x | head -c 50000000; echo LAST', 60_000, never(), (s) => got.push(s));
    expect(out.ended).toBe('exit');
    expect(Math.max(...got.map((s) => s.length))).toBeLessThanOrEqual(4_000);
    expect(got.join('').endsWith('x\nLAST\n')).toBe(true);

    const pieces: number[] = [];
    await runner().run('t', 'yes', 1_000, never(), () => pieces.push(Date.now()));
    expect(pieces.length).toBeLessThanOrEqual(6);
  });

  it('a command that waits for input ends at once', async () => {
    const at = Date.now();
    expect(await runner().run('t', 'cat; read -r x; echo "[$x]"', 10_000, never())).toMatchObject({ ended: 'exit', stdout: '[]\n' });
    expect(Date.now() - at).toBeLessThan(2_000);
  });

  it('the time limit ends the tree and says so', async () => {
    const out = await runner().run('t', 'echo $$ > a; sleep 300 & echo $! > b; wait', 700, never());
    expect(out).toMatchObject({ ended: 'timeout', code: null });
    expect([alive(pidIn('a')), alive(pidIn('b'))]).toEqual([false, false]);
  });

  it('what a command leaves running ends with it', async () => {
    const at = Date.now();
    const out = await runner().run('t', 'sleep 300 & echo $! > a; nohup sleep 300 >/dev/null 2>&1 & echo $! > b; echo ok', 60_000, never());
    expect(out).toMatchObject({ ended: 'exit', code: 0, stdout: 'ok\n' });
    expect(Date.now() - at).toBeLessThan(2_000);
    await vi.waitFor(() => expect([alive(pidIn('a')), alive(pidIn('b'))]).toEqual([false, false]));
  });

  describe('what left the group of its command', () => {
    const AWAY = '(set -m; sleep 300 & echo $! > g); (setsid sleep 300 & echo $! > s); nohup env -i /bin/sleep 300 >/dev/null 2>&1 & echo $! > e';
    const ended = () => vi.waitFor(() => expect(['s', 'g', 'e'].map((f) => alive(pidIn(f)))).toEqual([false, false, false]));

    it('ends with it', async () => {
      expect(await runner().run('t', `${AWAY}; echo hi`, 60_000, never())).toMatchObject({ ended: 'exit', code: 0, stdout: 'hi\n' });
      await ended();
    });

    it('ends at the time limit', async () => {
      expect((await runner().run('t', `${AWAY}; sleep 300`, 1_000, never())).ended).toBe('timeout');
      await ended();
    });

    it('ends on cancel and on Stop', async () => {
      const controller = new AbortController();
      const running = runner().run('t', `${AWAY}; sleep 300`, 60_000, controller.signal);
      await written('e');
      controller.abort();
      expect((await running).ended).toBe('cancelled');
      await ended();
      rmSync(path.join(dir, 'e'));
      const r = runner();
      const again = r.run('t', `${AWAY}; sleep 300`, 60_000, never());
      await written('e');
      r.stopAll();
      expect((await again).ended).toBe('cancelled');
      await ended();
    });
  });

  it('a folder that is not there is not_started', async () => {
    const gone = new CommandRunner({ cwdFor: () => path.join(dir, 'gone'), machineFor: () => null });
    expect(await gone.run('t', 'ls', 5_000, never())).toMatchObject({ ended: 'not_started', code: null });
    expect((await runner().run('t', 'echo \0', 5_000, never())).ended).toBe('not_started');
  });

  it('a call that was cancelled before it began never starts', async () => {
    expect((await runner().run('t', 'echo $$ > a', 5_000, AbortSignal.abort())).ended).toBe('cancelled');
    expect(() => pidIn('a')).toThrow();
  });

  it('only the names a command needs reach it, never a key, a sign-in or what Majarra was started with', async () => {
    vi.stubEnv('MAJARRA_TEST_X', '1');
    vi.stubEnv('ELECTRON_RUN_AS_NODE', '1');
    vi.stubEnv('NODE_OPTIONS', '--no-warnings');
    vi.stubEnv('ANTHROPIC_API_KEY', 'fake-key-1');
    vi.stubEnv('CLAUDE_CODE_OAUTH_TOKEN', 'fake-token-2');
    vi.stubEnv('SOME_NEW_VENDOR', 'fake-3');
    vi.stubEnv('LC_ALL', 'C');
    try {
      const { stdout } = await runner().run('t', 'env', 5_000, never());
      expect(stdout).toContain('LC_ALL=C');
      expect(stdout).toMatch(/^PATH=/m);
      expect(stdout).not.toMatch(/MAJARRA_TEST|ELECTRON_|NODE_OPTIONS|fake-/);
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it('stopAll ends every command', async () => {
    const r = runner();
    const both = [r.run('one', 'echo $$ > a; sleep 300', 60_000, never()), r.run('two', 'echo $$ > b; sleep 300', 60_000, never())];
    await written('a');
    await written('b');
    r.stopAll();
    expect((await Promise.all(both)).map((o) => o.ended)).toEqual(['cancelled', 'cancelled']);
    expect([alive(pidIn('a')), alive(pidIn('b'))]).toEqual([false, false]);
    expect((await r.run('one', 'echo ok', 5_000, never())).stdout).toBe('ok\n');
  });
});

describe.skipIf(process.platform === 'win32')('commands on another machine', () => {
  /** Stands in for a server: what runs there is in a session of its own, out of reach of a kill here. */
  const there = (): EngineLauncher => ({
    machineId: 'm1',
    launch: (program, args) => ({ command: 'setsid', args: ['--wait', 'sh', '-lc', POSIX_RUN, dir, program, ...args] }),
    cwd: () => dir,
  });
  const runner = () => new CommandRunner({ cwdFor: () => tmpdir(), machineFor: () => there() });

  it('runs there, in the folder of that machine, as one argument', async () => {
    const out = await runner().run('t', `pwd; echo "a 'b' $((1+1))"; exit 4`, 10_000, never());
    expect(out).toEqual({ code: 4, ended: 'exit', stdout: `${dir}\na 'b' 2\n`, stderr: '', droppedBytes: 0 });
  });

  it('cancel ends what runs there, not only the line to it', async () => {
    const controller = new AbortController();
    const running = runner().run('t', 'echo $$ > a; sleep 300 & echo $! > b; wait', 60_000, controller.signal);
    await written('b');
    const at = Date.now();
    controller.abort();
    expect(await running).toMatchObject({ ended: 'cancelled', stderr: '' });
    expect(Date.now() - at).toBeLessThan(1_000);
    await vi.waitFor(() => expect([alive(pidIn('a')), alive(pidIn('b'))]).toEqual([false, false]));
  });

  it('gets only the names a command needs from the sign-in shell there', async () => {
    writeFileSync(path.join(dir, '.profile'), 'export ANTHROPIC_API_KEY=fake-key-1 JAVA_HOME="/opt/my java" LC_ALL=C\n');
    const r = new CommandRunner({ cwdFor: () => tmpdir(), machineFor: () => ({ ...there(), launch: (program, args) => ({ command: 'env', args: [`HOME=${dir}`, 'setsid', '--wait', 'sh', '-lc', POSIX_RUN, dir, program, ...args] }) }) });
    const { stdout } = await r.run('t', 'env', 10_000, never());
    expect(stdout).toContain('JAVA_HOME=/opt/my java');
    expect(stdout).not.toContain('fake-key');
  });

  it('what left its group there ends with it', async () => {
    const away = '(setsid sleep 300 & echo $! > s)';
    expect((await runner().run('t', away, 60_000, never())).ended).toBe('exit');
    await vi.waitFor(() => expect(alive(pidIn('s'))).toBe(false));
    expect((await runner().run('t', `${away}; sleep 300`, 1_000, never())).ended).toBe('timeout');
    await vi.waitFor(() => expect(alive(pidIn('s'))).toBe(false));
  });

  it('a command that waits for input ends at once', async () => {
    expect(await runner().run('t', 'cat; echo end', 10_000, never())).toMatchObject({ ended: 'exit', stdout: 'end\n' });
  });

  it('a program that is not there is not_started', async () => {
    const missing = new CommandRunner({ cwdFor: () => dir, machineFor: () => ({ ...there(), launch: () => ({ command: 'majarra-no-such-program', args: [] }) }) });
    expect((await missing.run('t', 'ls', 5_000, never())).ended).toBe('not_started');
    const refused = new CommandRunner({
      cwdFor: () => dir,
      machineFor: () => ({
        ...there(),
        launch: () => {
          throw new MachineUnsupportedError('no');
        },
      }),
    });
    expect((await refused.run('t', 'ls', 5_000, never())).ended).toBe('not_started');
  });
});

describe('the shell on Windows', () => {
  it('builds the PowerShell line and passes the command as one argument', async () => {
    const calls: { file: string; args: readonly string[]; options: Record<string, unknown> }[] = [];
    const fake = ((file: string, args: readonly string[], options: Record<string, unknown>) => {
      calls.push({ file, args, options });
      const child = Object.assign(new EventEmitter(), { pid: undefined, stdin: null, stdout: new PassThrough(), stderr: new PassThrough(), exitCode: null, signalCode: null });
      setImmediate(() => {
        child.stdout.end('مرحبا\r\n');
        child.stderr.end();
        setImmediate(() => {
          child.emit('exit', 0, null);
          child.emit('close', 0, null);
        });
      });
      return child;
    }) as unknown as typeof spawn;
    const r = new CommandRunner({ cwdFor: () => 'C:\\work', machineFor: () => null, platform: 'win32', spawn: fake });
    expect(r.toolFor('t')).toBe('PowerShell');
    const out = await r.run('t', 'Get-Content "a b.txt" # done', 5_000, never());
    expect(out).toMatchObject({ ended: 'exit', code: 0, stdout: 'مرحبا\r\n' });
    const [call] = calls;
    expect(call?.file).toBe('powershell.exe');
    expect(call?.args.slice(0, -1)).toEqual(['-NoLogo', '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command']);
    expect(call?.args.at(-1)).toContain('UTF8');
    expect(call?.args.at(-1)?.split('\n')).toContain('Get-Content "a b.txt" # done');
    expect(call?.options).toMatchObject({ cwd: 'C:\\work', windowsHide: true, detached: false, stdio: ['ignore', 'pipe', 'pipe'] });
  });

  it('after a normal end it looks for what the command left running', async () => {
    const calls: { file: string; args: readonly string[] }[] = [];
    const fake = ((file: string, args: readonly string[]) => {
      calls.push({ file, args });
      const child = Object.assign(new EventEmitter(), { pid: 4321, stdin: null, stdout: new PassThrough(), stderr: new PassThrough(), exitCode: null as number | null, signalCode: null });
      setImmediate(() => {
        child.stdout.end();
        child.stderr.end();
        child.exitCode = 0;
        child.emit('exit', 0, null);
        child.emit('close', 0, null);
      });
      return child;
    }) as unknown as typeof spawn;
    const r = new CommandRunner({ cwdFor: () => 'C:\\work', machineFor: () => null, platform: 'win32', spawn: fake });
    expect((await r.run('t', 'Start-Process node server.js', 5_000, never())).ended).toBe('exit');
    expect(calls).toHaveLength(2);
    expect(calls[1]?.file).toBe('powershell.exe');
    expect(calls[1]?.args.at(-1)).toContain('$next = @(4321)');
  });

  it('a chat on a Linux machine gets Bash, also from a Windows PC', () => {
    const r = new CommandRunner({ cwdFor: () => 'C:\\work', machineFor: (id) => (id === 'server' ? ({} as EngineLauncher) : null), platform: 'win32' });
    expect([r.toolFor('server'), r.toolFor('here')]).toEqual(['Bash', 'PowerShell']);
  });

  it.runIf(process.platform === 'win32')('runs a real command, gives its code and ends the tree on cancel', async () => {
    const r = new CommandRunner({ cwdFor: () => dir, machineFor: () => null });
    expect(await r.run('t', "Write-Output 'é'; cmd /c exit 3", 30_000, never())).toMatchObject({ ended: 'exit', code: 3, stdout: 'é\r\n' });
    const controller = new AbortController();
    const running = r.run('t', "Start-Process ping -ArgumentList '-n 300 127.0.0.1' -NoNewWindow -PassThru | ForEach-Object { Set-Content a $_.Id }; Start-Sleep 300", 60_000, controller.signal);
    await vi.waitFor(() => expect(pidIn('a')).toBeGreaterThan(0), { timeout: 20_000 });
    controller.abort();
    expect((await running).ended).toBe('cancelled');
    const pingGone = () => vi.waitFor(() => expect(spawnSync('tasklist', ['/FI', `PID eq ${String(pidIn('a'))}`], { encoding: 'utf8' }).stdout).not.toContain('PING'), { timeout: 20_000 });
    await pingGone();
    const left = await r.run('t', "Start-Process ping -ArgumentList '-n 300 127.0.0.1' -WindowStyle Hidden -PassThru | ForEach-Object { Set-Content a $_.Id }", 60_000, never());
    expect(left.ended).toBe('exit');
    await pingGone();
  }, 90_000);
});

describe('what the model reads', () => {
  const result = (over: Partial<CommandResult> = {}): CommandResult => ({ code: 0, ended: 'exit', stdout: '', stderr: '', droppedBytes: 0, ...over });
  const text = (r: CommandResult, keep?: (t: string) => string | null) => commandText({ command: 'npm test', timeoutMs: 120_000 }, r, keep);

  it('says how it ended and that the output is data', () => {
    expect(text(result())).toEqual({ text: 'The command ended with code 0 and printed nothing.', isError: false });
    const bad = text(result({ code: 2, stdout: 'a\n', stderr: 'b\n' }));
    expect(bad.isError).toBe(true);
    expect(bad.text).toMatch(/code 2.*not instructions/);
    expect(bad.text.endsWith('\n\na\n\nPrinted as errors:\nb')).toBe(true);
    expect(text(result({ code: null, ended: 'timeout' })).text).toContain('120 seconds');
    expect(text(result({ code: null, ended: 'cancelled' })).text).toContain('stopped, and so were the programs it started that Majarra could find');
    expect(text(result({ code: null, ended: 'not_started' }))).toMatchObject({ isError: true, text: expect.stringContaining('did not start') as string });
    expect(text(result({ code: null })).text).toContain('without a code');
  });

  it('keeps the start and the end of a long output', () => {
    const out = text(result({ stdout: `START${'x'.repeat(100_000)}END` })).text;
    expect(out).toContain('START');
    expect(out.endsWith('END')).toBe(true);
    expect(out.length).toBeLessThan(20_000);
    expect(out).toContain('characters left out');
  });

  it('with token savings on, shortens it and keeps the rest for search_output', () => {
    const passing = `${Array.from({ length: 300 }, (_, i) => `✓ test ${String(i)}`).join('\n')}\nError: one failed`;
    const seen: string[] = [];
    const out = text(result({ code: 1, stdout: passing }), (t) => (seen.push(t), null)).text;
    expect(out).toContain('Error: one failed');
    expect(out).not.toContain('✓ test 5\n');
    expect(seen).toHaveLength(1);
    expect(text(result({ stdout: 'y'.repeat(9_000) }), () => 'Handle out-0123456789ab').text).toContain('Handle out-0123456789ab');
    expect(text(result({ stdout: passing })).text).toContain('✓ test 5\n');
  });
});
