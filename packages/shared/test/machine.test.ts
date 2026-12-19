import { describe, expect, it } from 'vitest';
import { isKeyFilePath, isPosixFolder, isWindowsFolder, machineCheckSchema, machineDraftSchema, machineRequestSchemas } from '../src/index.js';

const BOT = '0b1c2d3e-4f50-4612-8a7b-9c0d1e2f3a4b';

describe('machines (2026-12-19)', () => {
  it('takes a WSL distro, an SSH server and a Docker container', () => {
    expect(machineDraftSchema.safeParse({ kind: 'wsl', name: 'Ubuntu', distro: 'Ubuntu-24.04' }).success).toBe(true);
    expect(
      machineDraftSchema.safeParse({ kind: 'ssh', name: 'Box', host: 'box.example.com', port: 22, user: 'me', keyFile: null, os: 'linux', workdir: '/home/me/work' })
        .success,
    ).toBe(true);
    expect(
      machineDraftSchema.safeParse({ kind: 'ssh', name: 'Win', host: '10.0.0.5', port: 2222, user: 'me', keyFile: 'C:\\Users\\me\\.ssh\\id_ed25519', os: 'windows', workdir: 'C:\\work' })
        .success,
    ).toBe(true);
    expect(machineDraftSchema.safeParse({ kind: 'docker', name: 'App', container: 'my-app_1', context: null, workdir: '/app' }).success).toBe(true);
  });

  it('refuses anything that could become an option or shell syntax on a command line', () => {
    const ssh = { kind: 'ssh', name: 'Box', host: 'box', port: 22, user: 'me', keyFile: null, os: 'linux', workdir: '/w' };
    expect(machineDraftSchema.safeParse({ ...ssh, host: '-oProxyCommand=calc' }).success).toBe(false);
    expect(machineDraftSchema.safeParse({ ...ssh, user: '-l' }).success).toBe(false);
    expect(machineDraftSchema.safeParse({ ...ssh, user: 'me;rm' }).success).toBe(false);
    expect(machineDraftSchema.safeParse({ ...ssh, keyFile: '-oProxyCommand=x' }).success).toBe(false);
    expect(machineDraftSchema.safeParse({ ...ssh, keyFile: 'id_rsa' }).success).toBe(false);
    expect(machineDraftSchema.safeParse({ ...ssh, workdir: 'work' }).success).toBe(false);
    expect(machineDraftSchema.safeParse({ ...ssh, os: 'windows', workdir: '/w' }).success).toBe(false);
    expect(machineDraftSchema.safeParse({ ...ssh, password: 'x' }).success).toBe(false);
    expect(machineDraftSchema.safeParse({ kind: 'wsl', name: 'U', distro: '--exec' }).success).toBe(false);
    expect(machineDraftSchema.safeParse({ kind: 'docker', name: 'D', container: '-it', context: null, workdir: '/' }).success).toBe(false);
    expect(machineDraftSchema.safeParse({ kind: 'local', name: 'PC' }).success).toBe(false);
  });

  it('checks folders and key paths', () => {
    expect(isPosixFolder('/home/me')).toBe(true);
    expect(isPosixFolder('/home/../etc')).toBe(false);
    expect(isPosixFolder('~/work')).toBe(false);
    expect(isWindowsFolder('C:\\work\\a b')).toBe(true);
    expect(isWindowsFolder('C:\\work&calc')).toBe(false);
    expect(isKeyFilePath('/home/me/.ssh/id_ed25519')).toBe(true);
    expect(isKeyFilePath('C:\\Users\\me\\.ssh\\id')).toBe(true);
    expect(isKeyFilePath('-i')).toBe(false);
  });

  it('a bot or chat picks a stored machine, or null for this PC', () => {
    expect(machineRequestSchemas['machine.setForBot'].safeParse({ botId: BOT, machineId: null }).success).toBe(true);
    expect(machineRequestSchemas['machine.setForBot'].safeParse({ botId: BOT, machineId: 'local' }).success).toBe(false);
    expect(machineRequestSchemas['machine.check'].safeParse({ id: 'local' }).success).toBe(true);
  });

  it('a check answers codes only', () => {
    expect(machineCheckSchema.safeParse({ machineId: 'local', reachable: true, os: 'linux', clis: ['claude'], problem: null }).success).toBe(true);
    expect(machineCheckSchema.safeParse({ machineId: 'local', reachable: false, os: null, clis: [], problem: 'auth', stderr: 'x' }).success).toBe(false);
  });
});
