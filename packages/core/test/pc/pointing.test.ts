/** P12-B2: what the person points at, gated before any bot sees it. */
import { describe, expect, it } from 'vitest';
import { POINT_NAME_MAX, POINT_TEXT_MAX, pointExe, readPointed, type PcPointer, type PointRead } from '../../src/pc/pointing.js';

const NOTEPAD: PointRead = {
  app: { exe: 'C:\\Windows\\notepad.exe', title: 'notes.txt - Notepad', id: '1:2' },
  kind: 'document',
  name: 'Text editor',
  value: 'The whole file',
  selection: '',
  password: false,
};

const pointer = (read: PointRead | null | Error): PcPointer & { modes: string[] } => {
  const modes: string[] = [];
  return {
    modes,
    point: async (mode) => {
      modes.push(mode);
      if (read instanceof Error) throw read;
      return read;
    },
  };
};
const anyApp = { allowed: () => true };

describe('readPointed', () => {
  it('reads the app, the control and its text, preferring a selection', async () => {
    const p = pointer({ ...NOTEPAD, selection: 'just this\nand this' });
    expect(await readPointed(p, 'pointer', anyApp)).toEqual({
      status: 'item',
      item: { exe: 'notepad.exe', title: 'notes.txt - Notepad', kind: 'document', name: 'Text editor', text: 'just this\nand this' },
    });
    expect(p.modes).toEqual(['pointer']);
    expect(await readPointed(pointer(NOTEPAD), 'focus', anyApp)).toMatchObject({ status: 'item', item: { text: 'The whole file' } });
  });

  it('gives nothing of a password field, not even its name', async () => {
    expect(await readPointed(pointer({ ...NOTEPAD, password: true, value: 'hunter2' }), 'focus', anyApp)).toEqual({
      status: 'empty',
      reason: 'password',
      exe: 'notepad.exe',
    });
  });

  it('keeps password managers, banking apps and security settings closed', async () => {
    const at = (exe: string, title: string) => readPointed(pointer({ ...NOTEPAD, app: { exe, title } }), 'pointer', anyApp);
    expect(await at('1Password.exe', 'Vault')).toMatchObject({ status: 'empty', reason: 'password-manager' });
    expect(await at('chrome.exe', 'Al Rajhi Bank - Online Banking')).toMatchObject({ status: 'empty', reason: 'banking' });
    expect(await at('msedge.exe', 'مصرف الإنماء')).toMatchObject({ status: 'empty', reason: 'banking' });
    expect(await at('SecHealthUI.exe', 'Windows Security')).toMatchObject({ status: 'empty', reason: 'security-settings' });
  });

  it('gives nothing from an app the person has not allowed', async () => {
    const seen: string[] = [];
    const result = await readPointed(pointer(NOTEPAD), 'pointer', { allowed: (exe) => (seen.push(exe), false) });
    expect(result).toEqual({ status: 'empty', reason: 'not-allowed', exe: 'notepad.exe' });
    expect(seen).toEqual(['notepad.exe']);
  });

  it('is empty, not an error, when nothing can be read', async () => {
    expect(await readPointed(pointer(null), 'pointer', anyApp)).toEqual({ status: 'empty', reason: 'nothing' });
    expect(await readPointed(pointer(new Error('helper died')), 'pointer', anyApp)).toEqual({ status: 'empty', reason: 'nothing' });
    expect(await readPointed(pointer({ ...NOTEPAD, app: { exe: ' ', title: '' } }), 'pointer', anyApp)).toEqual({ status: 'empty', reason: 'nothing' });
    expect(await readPointed(pointer({ ...NOTEPAD, app: { ...NOTEPAD.app, title: '' }, name: '', value: '' }), 'pointer', anyApp)).toEqual({
      status: 'empty',
      reason: 'nothing',
      exe: 'notepad.exe',
    });
  });

  it('caps every field and drops control characters and direction overrides', async () => {
    const long = 'x'.repeat(POINT_TEXT_MAX + 50);
    const result = await readPointed(
      pointer({ ...NOTEPAD, name: `a\tb\u202Ec${'n'.repeat(POINT_NAME_MAX)}`, value: `${long}\u0007`, kind: 'edit\r\n' }),
      'focus',
      anyApp,
    );
    if (result.status !== 'item') throw new Error('expected an item');
    expect(result.item.name.startsWith('a b c')).toBe(true);
    expect(result.item.name.length).toBe(POINT_NAME_MAX + 1);
    expect(result.item.text.length).toBe(POINT_TEXT_MAX + 1);
    expect(result.item.text.endsWith('…')).toBe(true);
    expect(result.item.kind).toBe('edit');
  });

  it('keys the allow list by the lowercase program file', () => {
    expect(pointExe(' C:\\Program Files\\App\\Spotify.EXE ')).toBe('spotify.exe');
  });
});
