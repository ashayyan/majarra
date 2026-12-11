/** P11-B10: a PC app is named by its program file. */
import { describe, expect, it } from 'vitest';
import { pcAppExe } from '../src/index.js';
import { PC_APPS_MAX, pcRequestSchemas, pcResponseSchemas, pcStateSchema } from '../src/pc.js';
import { ipcRequestSchemas } from '../src/ipc.js';

describe('pcAppExe', () => {
  it('keeps the program file, lower case, with no folder', () => {
    expect(pcAppExe('Spotify.exe')).toBe('spotify.exe');
    expect(pcAppExe('C:\\Program Files\\Spotify\\Spotify.exe')).toBe('spotify.exe');
    expect(pcAppExe('/opt/app/My App.EXE')).toBe('my app.exe');
    expect(pcAppExe('  ｓｐｏｔｉｆｙ.exe ')).toBe('spotify.exe');
  });

  it('refuses anything that is not a program file', () => {
    for (const bad of [undefined, 7, '', 'spotify', 'run.bat', '.exe', '-x.exe', 'a:b.exe', 'x\u0000.exe', `${'a'.repeat(100)}.exe`]) {
      expect(pcAppExe(bad)).toBeNull();
    }
  });
});


const BOT = '11111111-1111-4111-8111-111111111111';

describe('PC IPC (P11-B10)', () => {
  it('is part of the allowlist', () => {
    for (const ch of Object.keys(pcRequestSchemas)) expect(ch in ipcRequestSchemas).toBe(true);
  });

  it('apps are program files, at most the limit, for a real bot id', () => {
    const set = pcRequestSchemas['pc.setApps'];
    expect(set.safeParse({ botId: BOT, apps: ['Spotify.exe', 'C:\\Apps\\vlc.exe'] }).success).toBe(true);
    expect(set.safeParse({ botId: BOT, apps: [] }).success).toBe(true);
    expect(set.safeParse({ botId: BOT, apps: ['spotify'] }).success).toBe(false);
    expect(set.safeParse({ botId: 'dj', apps: ['spotify.exe'] }).success).toBe(false);
    expect(set.safeParse({ botId: BOT, apps: Array.from({ length: PC_APPS_MAX + 1 }, (_, i) => `a${String(i)}.exe`) }).success).toBe(false);
    expect(set.safeParse({ botId: BOT, apps: ['spotify.exe'], start: true }).success).toBe(false);
  });

  it('start and stop name a bot, or stop names none for all', () => {
    expect(pcRequestSchemas['pc.start'].safeParse({ botId: BOT }).success).toBe(true);
    expect(pcRequestSchemas['pc.start'].safeParse({}).success).toBe(false);
    expect(pcRequestSchemas['pc.stop'].safeParse({}).success).toBe(true);
    expect(pcRequestSchemas['pc.stop'].safeParse({ botId: BOT }).success).toBe(true);
  });

  it('state is strict', () => {
    expect(pcStateSchema.safeParse({ ready: false, active: [BOT] }).success).toBe(true);
    expect(pcStateSchema.safeParse({ ready: false, active: ['dj'] }).success).toBe(false);
    expect(pcStateSchema.safeParse({ ready: true, active: [], extra: 1 }).success).toBe(false);
    expect(pcResponseSchemas['pc.apps'].safeParse({ botId: BOT, apps: ['spotify.exe'] }).success).toBe(true);
  });
});
