/** Machines (2026-12-19): how a program starts on WSL, a server and a container; quoting is the point. */
import { execFileSync } from 'node:child_process';
import { describe, expect, it } from 'vitest';
import type { Machine } from '@majarra/shared';
import {
  POSIX_RUN,
  PROBE_DONE,
  machineCwd,
  machineLaunch,
  machineProbe,
  machineTerminal,
  parseProbe,
  parseWslList,
  problemOf,
  runsPrograms,
  shQuote,
  toWslPath,
} from '../../src/machines/machine-command.js';

const AT = '2026-12-19T10:00:00.000Z';
const ID = '11111111-2222-4333-8444-555555555555';
const wsl: Machine = { id: ID, name: 'Ubuntu', createdAt: AT, kind: 'wsl', distro: 'Ubuntu-24.04' };
const ssh: Machine = { id: ID, name: 'Box', createdAt: AT, kind: 'ssh', host: 'box.example.com', port: 2222, user: 'me', keyFile: null, os: 'linux', workdir: '/home/me/work' };
const sshKey = { ...ssh, keyFile: '/home/me/.ssh/id_ed25519' } as Machine;
const winSsh = { ...ssh, os: 'windows', workdir: 'C:\\work' } as Machine;
const docker: Machine = { id: ID, name: 'App', createdAt: AT, kind: 'docker', container: 'my-app', context: null, workdir: '/app' };
const dockerCtx = { ...docker, context: 'remote-box' } as Machine;

/** Harmless if it were ever run: a wrong quote shows up as "injected" in the output, nothing more. */
const TRICKY = `it's "quoted" $HOME \`echo injected\` $(echo injected) ; & | > < \\ * \n new line`;

/** What a POSIX shell makes of `words` as arguments. */
const shellWords = (words: string): string[] =>
  execFileSync('sh', ['-c', `set -- ${words}; printf '%s\\0' "$@"`]).toString('utf8').split('\0').slice(0, -1);

describe('shQuote', () => {
  it('a POSIX shell reads every quoted argument back exactly', () => {
    const values = [TRICKY, '', "'", "''", 'a b', '--flag', '{"mcpServers":{}}', 'ä ب 中'];
    expect(shellWords(values.map(shQuote).join(' '))).toEqual(values);
  });

  it('refuses a NUL, which no shell argument can hold', () => {
    expect(() => shQuote('a\u0000b')).toThrow();
  });
});

describe('machineLaunch', () => {
  it('runs the program as it is on this PC', () => {
    expect(machineLaunch(null, 'claude', ['-p', 'x'])).toEqual({ command: 'claude', args: ['-p', 'x'] });
  });

  it("WSL: wsl.exe --exec, this PC's folder seen at /mnt, arguments as positional parameters", () => {
    expect(machineLaunch(wsl, 'claude', ['--x', TRICKY], 'C:\\Users\\me\\Majarra')).toEqual({
      command: 'wsl.exe',
      args: ['-d', 'Ubuntu-24.04', '--exec', 'sh', '-lc', POSIX_RUN, '/mnt/c/Users/me/Majarra', 'claude', '--x', TRICKY],
    });
  });

  it('Docker: docker exec -i in the folder the person set, with an optional context', () => {
    expect(machineLaunch(docker, 'codex', ['app-server'], 'C:\\x')).toEqual({
      command: 'docker',
      args: ['exec', '-i', 'my-app', 'sh', '-lc', POSIX_RUN, '/app', 'codex', 'app-server'],
    });
    expect(machineLaunch(dockerCtx, 'codex', []).args.slice(0, 3)).toEqual(['--context', 'remote-box', 'exec']);
  });

  it('SSH: batch mode, host keys checked, `--` before the host, and one fully quoted remote command', () => {
    const cmd = machineLaunch(ssh, 'claude', ['--append-system-prompt', TRICKY], 'C:\\x');
    expect(cmd.command).toBe('ssh');
    expect(cmd.args.slice(0, -2)).toEqual(['-T', '-o', 'BatchMode=yes', '-o', 'ConnectTimeout=10', '-o', 'ServerAliveInterval=30', '-p', '2222', '--']);
    expect(cmd.args.at(-2)).toBe('me@box.example.com');
    expect(cmd.args.join(' ')).not.toMatch(/StrictHostKeyChecking|UserKnownHostsFile/);
    // The remote login shell sees exactly: sh -lc POSIX_RUN <folder> claude <args>.
    expect(shellWords(cmd.args.at(-1) ?? '')).toEqual(['sh', '-lc', POSIX_RUN, '/home/me/work', 'claude', '--append-system-prompt', TRICKY]);
  });

  it('SSH with a key file passes only its path, with IdentitiesOnly', () => {
    const args = machineLaunch(sshKey, 'claude', []).args;
    const i = args.indexOf('-i');
    expect(args.slice(i, i + 4)).toEqual(['-i', '/home/me/.ssh/id_ed25519', '-o', 'IdentitiesOnly=yes']);
    expect(i).toBeLessThan(args.indexOf('--'));
  });

  it('a Windows server over SSH runs no CLI bot yet', () => {
    expect(runsPrograms(winSsh)).toBe(false);
    expect(runsPrograms(ssh)).toBe(true);
    expect(() => machineLaunch(winSsh, 'claude', [])).toThrow(/Windows server/);
  });

  it('the POSIX_RUN script starts the program in the folder with its arguments intact', () => {
    const out = execFileSync('sh', ['-c', POSIX_RUN, '/tmp', 'sh', '-c', 'pwd; printf "%s\\n" "$0"', TRICKY]).toString('utf8');
    expect(out).toBe(`/tmp\n${TRICKY}\n`);
  });
});

describe('folders', () => {
  it("maps this PC's folders into WSL", () => {
    expect(toWslPath('C:\\Users\\me\\a b')).toBe('/mnt/c/Users/me/a b');
    expect(toWslPath('D:\\')).toBe('/mnt/d');
    expect(toWslPath('\\\\wsl$\\Ubuntu\\home\\me')).toBe('/home/me');
    expect(toWslPath('\\\\wsl.localhost\\Ubuntu')).toBe('/');
    expect(toWslPath('\\\\server\\share')).toBeNull();
    expect(machineCwd(wsl, '\\\\server\\share')).toBe('/');
    expect(machineCwd(ssh, 'C:\\x')).toBe('/home/me/work');
    expect(machineCwd(null, 'C:\\x')).toBe('C:\\x');
  });
});

describe('terminal', () => {
  it('opens an interactive shell there', () => {
    expect(machineTerminal(wsl as Extract<Machine, { kind: 'wsl' }>, 'C:\\w')).toEqual({ command: 'wsl.exe', args: ['-d', 'Ubuntu-24.04', '--cd', 'C:\\w'] });
    const s = machineTerminal(ssh as Extract<Machine, { kind: 'ssh' }>, 'C:\\w');
    expect(s.args[0]).toBe('-t');
    expect(s.args.at(-2)).toBe('me@box.example.com');
    expect(shellWords(s.args.at(-1) ?? '').at(-1)).toBe('/home/me/work');
    expect(machineTerminal(docker as Extract<Machine, { kind: 'docker' }>, 'C:\\w').args.slice(0, 3)).toEqual(['exec', '-it', 'my-app']);
    expect(machineTerminal(winSsh as Extract<Machine, { kind: 'ssh' }>, 'C:\\w').args.at(-1)).toBe('me@box.example.com');
  });
});

describe('probe', () => {
  it('is a fixed command with no text from outside', () => {
    expect(machineProbe(wsl).args.slice(0, 5)).toEqual(['-d', 'Ubuntu-24.04', '--exec', 'sh', '-lc']);
    expect(machineProbe(docker).args.slice(0, 3)).toEqual(['exec', 'my-app', 'sh']);
    expect(machineProbe(ssh).args).toContain('ConnectTimeout=8');
    expect(machineProbe(winSsh).args.at(-1)).toMatch(/^\(for %c in/);
  });

  it('the POSIX probe script runs and ends with its marker', () => {
    const script = machineProbe(wsl).args.at(-1) ?? '';
    const out = execFileSync('sh', ['-c', script]).toString('utf8');
    expect(out).toContain(PROBE_DONE);
    const check = parseProbe(ID, { stdout: out, stderr: '', code: 0 });
    expect(check.reachable).toBe(true);
    expect(check.problem).toBeNull();
  });

  it('reads CLIs and the system, codes only', () => {
    expect(parseProbe(ID, { stdout: `cli:claude\ncli:codex\ncli:evil\nos:Linux\n${PROBE_DONE}\n`, stderr: '', code: 0 })).toEqual({
      machineId: ID,
      reachable: true,
      os: 'linux',
      clis: ['claude', 'codex'],
      problem: null,
    });
    expect(parseProbe(ID, { stdout: `cli:claude\r\nos:Windows \r\n${PROBE_DONE}\r\n`, stderr: '', code: 0 }).os).toBe('windows');
    expect(parseProbe(ID, { stdout: 'cli:claude\n', stderr: '', code: 0 }).reachable).toBe(false);
  });

  it('names why it failed', () => {
    expect(parseProbe(ID, { stdout: '', stderr: '', code: null, spawnError: 'ENOENT' }).problem).toBe('tool_missing');
    expect(parseProbe(ID, { stdout: '', stderr: '', code: null, timedOut: true }).problem).toBe('unreachable');
    expect(problemOf('Host key verification failed.')).toBe('host_key');
    expect(problemOf('me@box: Permission denied (publickey).')).toBe('auth');
    expect(problemOf('ssh: Could not resolve hostname box: Name or service not known')).toBe('unreachable');
    expect(problemOf('Error response from daemon: No such container: app')).toBe('no_container');
    expect(problemOf('Error response from daemon: container abc is not running')).toBe('no_container');
    expect(problemOf('There is no distribution with the supplied name.')).toBe('no_distro');
    expect(problemOf('something else')).toBe('unknown');
  });
});

describe('parseWslList', () => {
  it('reads the UTF-16 list wsl.exe prints', () => {
    const raw = Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from('Ubuntu-24.04\r\ndocker-desktop\r\n\r\nbad name!\r\n', 'utf16le')]);
    expect(parseWslList(raw)).toEqual(['Ubuntu-24.04', 'docker-desktop']);
    expect(parseWslList(Buffer.from('Debian\n', 'utf16le'))).toEqual(['Debian']);
    expect(parseWslList(Buffer.from('Debian\nUbuntu\n'))).toEqual(['Debian', 'Ubuntu']);
  });
});
