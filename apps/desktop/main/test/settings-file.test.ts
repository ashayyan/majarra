import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { LOAD_ERROR_URL, rendererResponse } from '../src/load-failure.js';
import { openNotificationSettings } from '../src/notification-settings.js';
import { openOnboardingSettings } from '../src/onboarding.js';
import { SETTINGS_FILE_NAME, readSettingsFile, writeSettingsKey } from '../src/settings-file.js';
import { openVoiceSettings } from '../src/voice.js';

const dirs: string[] = [];
function tempDir(): string {
  const dir = mkdtempSync(path.join(tmpdir(), 'majarra-settings-file-'));
  dirs.push(dir);
  return dir;
}
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

describe('settings.json', () => {
  it('saves one key and keeps the others', () => {
    const dir = tempDir();
    const file = path.join(dir, SETTINGS_FILE_NAME);
    writeSettingsKey(dir, file, 'a', 1);
    writeSettingsKey(dir, file, 'b', { on: true });
    writeSettingsKey(dir, file, 'a', 2);
    expect(readSettingsFile(file)).toEqual({ a: 2, b: { on: true } });
  });

  it('reads a missing, broken or odd file as nothing saved', () => {
    const file = path.join(tempDir(), SETTINGS_FILE_NAME);
    expect(readSettingsFile(file)).toBeNull();
    for (const content of ['not json', '[]', 'null', '"text"']) {
      writeFileSync(file, content);
      expect(readSettingsFile(file), content).toBeNull();
    }
  });

  it('creates the data folder when it does not exist yet', () => {
    const dir = path.join(tempDir(), 'nested', 'Majarra');
    const file = path.join(dir, SETTINGS_FILE_NAME);
    writeSettingsKey(dir, file, 'a', 1);
    expect(existsSync(file)).toBe(true);
  });

  it('never throws when the file cannot be written', () => {
    const plain = path.join(tempDir(), 'file.txt');
    writeFileSync(plain, 'a file, not a folder');
    const dir = path.join(plain, 'Majarra');
    expect(() => writeSettingsKey(dir, path.join(dir, SETTINGS_FILE_NAME), 'a', 1)).not.toThrow();
  });

  it('a profile that chose Arabic in an older version keeps its other settings, and the app speaks English', async () => {
    const dir = tempDir();
    const file = path.join(dir, SETTINGS_FILE_NAME);
    const old = {
      locale: 'ar',
      onboarding: { done: true, step: 'message' },
      voice: { on: true, model: 'cohere-transcribe', language: 'ar' },
      autoReview: { on: true },
    };
    writeFileSync(file, JSON.stringify(old));

    expect(openOnboardingSettings(dir).get()).toEqual({ done: true, step: 'message' });
    expect(openVoiceSettings(dir).get()).toEqual({ on: true, model: 'cohere-transcribe' });

    const notifications = openNotificationSettings(dir);
    const chosen = notifications.set({ ...notifications.get(), quiet: { from: '22:00', to: '07:00' } });
    expect(JSON.parse(readFileSync(file, 'utf8'))).toEqual({ ...old, notifications: chosen });

    const page = await (await rendererResponse(dir, LOAD_ERROR_URL, { log: vi.fn() })).text();
    expect(page).toContain('<html lang="en" dir="ltr">');
    expect(page).toContain('Majarra could not load its interface');
  });
});
