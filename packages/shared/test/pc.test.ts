/** P11-B10: a PC app is named by its program file. */
import { describe, expect, it } from 'vitest';
import { pcAppExe } from '../src/index.js';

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
