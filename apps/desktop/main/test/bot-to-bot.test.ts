import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { openBotToBotSettings } from '../src/bot-to-bot.js';
import { SETTINGS_FILE_NAME } from '../src/settings-file.js';

const dirs: string[] = [];
function tempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'majarra-bot-to-bot-'));
  dirs.push(dir);
  return dir;
}
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});
const saved = (dir: string): unknown => JSON.parse(readFileSync(join(dir, SETTINGS_FILE_NAME), 'utf8'));

describe('openBotToBotSettings (P12-H5)', () => {
  it('is on in a fresh profile', () => {
    const settings = openBotToBotSettings(tempDir());
    expect(settings.get()).toEqual({ on: true });
    expect(settings.on()).toBe(true);
  });

  it('stays off across restarts once turned off, next to the other settings', () => {
    const dir = tempDir();
    writeFileSync(join(dir, SETTINGS_FILE_NAME), JSON.stringify({ locale: 'ar' }));
    const settings = openBotToBotSettings(dir);
    expect(settings.set({ on: false })).toEqual({ on: false });
    expect(settings.on()).toBe(false);
    expect(saved(dir)).toEqual({ locale: 'ar', botToBot: { on: false } });
    expect(openBotToBotSettings(dir).get()).toEqual({ on: false });
  });

  it('a broken saved value means on', () => {
    const dir = tempDir();
    writeFileSync(join(dir, SETTINGS_FILE_NAME), JSON.stringify({ botToBot: { on: 'no' } }));
    expect(openBotToBotSettings(dir).on()).toBe(true);
  });
});
