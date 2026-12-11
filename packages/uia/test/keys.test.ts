import { describe, expect, it } from 'vitest';
import { parseKey } from '../src/keys.js';

describe('parseKey', () => {
  it('reads keys and shortcuts as virtual-key codes, modifiers first', () => {
    expect(parseKey('Enter')).toEqual([0x0d]);
    expect(parseKey('a')).toEqual([0x41]);
    expect(parseKey('7')).toEqual([0x37]);
    expect(parseKey('F5')).toEqual([0x74]);
    expect(parseKey('F24')).toEqual([0x87]);
    expect(parseKey('Ctrl+S')).toEqual([0x11, 0x53]);
    expect(parseKey('ctrl+shift+tab')).toEqual([0x11, 0x10, 0x09]);
    expect(parseKey('Alt+F4')).toEqual([0x12, 0x73]);
    expect(parseKey('PageDown')).toEqual([0x22]);
    expect(parseKey('Ctrl+Ctrl+A')).toEqual([0x11, 0x41]);
  });

  it('never presses the Windows key, and refuses what it does not know', () => {
    for (const k of ['Win+R', 'Win', 'Meta+L', 'Ctrl', 'Ctrl+', '+A', 'F25', 'F0', 'Hyper+A', 'AB', '', 'Ctrl+Shift+Alt+Ctrl+A']) expect(parseKey(k)).toBeNull();
  });
});
