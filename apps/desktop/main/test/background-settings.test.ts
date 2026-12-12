import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { openBackgroundSettings } from '../src/background-settings.js';
import { createDefaultHandlers } from '../src/handlers.js';

const dirs: string[] = [];
const dataDir = () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'majarra-background-'));
  dirs.push(dir);
  return dir;
};
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

describe('background settings (P5-B6)', () => {
  it('starts with both switches off, also over a broken file', () => {
    const dir = dataDir();
    writeFileSync(path.join(dir, 'settings.json'), '{"background": {"keepWorking": "yes"}}');
    expect(openBackgroundSettings(dir, 'windows').get()).toEqual({ keepWorking: false, startAtLogin: false, loginItem: 'windows' });
  });

  it('saves next to the other settings and reads them back', () => {
    const dir = dataDir();
    writeFileSync(path.join(dir, 'settings.json'), '{"locale": "ar"}');
    expect(openBackgroundSettings(dir, 'mac').set({ keepWorking: true, startAtLogin: true })).toEqual({
      keepWorking: true,
      startAtLogin: true,
      loginItem: 'mac',
    });
    const file = JSON.parse(readFileSync(path.join(dir, 'settings.json'), 'utf8')) as Record<string, unknown>;
    expect(file.locale).toBe('ar');
    expect(file.background).toEqual({ keepWorking: true, startAtLogin: true });
    expect(openBackgroundSettings(dir, 'mac').get()).toEqual({ keepWorking: true, startAtLogin: true, loginItem: 'mac' });
  });

  it('starts with the computer only while it keeps working, and only where this PC can', () => {
    const dir = dataDir();
    expect(openBackgroundSettings(dir, 'windows').set({ keepWorking: false, startAtLogin: true }).startAtLogin).toBe(false);
    expect(openBackgroundSettings(dir, 'none').set({ keepWorking: true, startAtLogin: true })).toEqual({
      keepWorking: true,
      startAtLogin: false,
      loginItem: 'none',
    });
    // A file saved on Windows and read where no startup entry can be made.
    writeFileSync(path.join(dir, 'settings.json'), '{"background": {"keepWorking": true, "startAtLogin": true}}');
    expect(openBackgroundSettings(dir, 'none').get().startAtLogin).toBe(false);
  });

  it('answers both channels through the handlers', async () => {
    const store = openBackgroundSettings(dataDir(), 'windows');
    const handlers = createDefaultHandlers({ appVersion: '0.0.0', background: store });
    expect(await handlers['settings.setBackground']({ keepWorking: true, startAtLogin: false })).toEqual({
      keepWorking: true,
      startAtLogin: false,
      loginItem: 'windows',
    });
    expect(await handlers['settings.getBackground']({})).toEqual({ keepWorking: true, startAtLogin: false, loginItem: 'windows' });
    await expect(createDefaultHandlers({ appVersion: '0.0.0' })['settings.getBackground']({})).rejects.toThrow();
  });
});
