import { describe, expect, it, vi } from 'vitest';
import { E2E_PRESS_HOOK, FAKE_POINT_ENV, createE2ePointer, createE2eShortcuts } from '../src/e2e-hooks.js';

const READ = {
  app: { exe: 'C:\\fixture\\notes.exe', title: 'Fixture notes' },
  kind: 'edit',
  name: 'Text',
  value: 'Total 12,400',
  selection: '',
  password: false,
};

describe('E2E chords (P12-Q1)', () => {
  it('holds chords in memory and presses them from the hook, one holder each', () => {
    const target: Record<string, unknown> = {};
    const shortcuts = createE2eShortcuts(target);
    const press = target[E2E_PRESS_HOOK] as (chord: unknown) => boolean;
    const opened = vi.fn();
    expect(shortcuts.register('Control+Alt+Space', opened)).toBe(true);
    expect(shortcuts.register('Control+Alt+Space', () => undefined)).toBe(false);
    expect(press('Control+Alt+Space')).toBe(true);
    expect(opened).toHaveBeenCalledTimes(1);
    expect(press('Control+Alt+K')).toBe(false);
    expect(press(42)).toBe(false);
    shortcuts.unregister('Control+Alt+Space');
    expect(press('Control+Alt+Space')).toBe(false);
  });
});

describe('E2E pointer (P12-Q1)', () => {
  it('is null when the variable is unset or empty', () => {
    expect(createE2ePointer({})).toBeNull();
    expect(createE2ePointer({ [FAKE_POINT_ENV]: '' })).toBeNull();
  });

  it('answers each mode with its read, null when left out', async () => {
    const pointer = createE2ePointer({ [FAKE_POINT_ENV]: JSON.stringify({ pointer: READ }) });
    await expect(pointer?.point('pointer')).resolves.toEqual(READ);
    await expect(pointer?.point('focus')).resolves.toBeNull();
  });

  it('ignores a value that does not parse, and logs only that', () => {
    const log = vi.fn();
    expect(createE2ePointer({ [FAKE_POINT_ENV]: '{nope' }, log)).toBeNull();
    expect(createE2ePointer({ [FAKE_POINT_ENV]: JSON.stringify({ pointer: { ...READ, password: 'no' } }) }, log)).toBeNull();
    expect(log).toHaveBeenCalledTimes(2);
    expect(log).toHaveBeenCalledWith({ event: 'fake-point-unreadable' });
  });
});
