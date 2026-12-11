import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { SETTINGS_FILE_NAME, localeFromSystemLanguages, openLocaleSettings } from '../src/locale.js';

describe('localeFromSystemLanguages (D21)', () => {
  it('maps any Arabic first language to ar', () => {
    for (const lang of ['ar-SA', 'ar-AE', 'ar', 'ar-EG', 'AR-sa', 'ar_SA']) {
      expect(localeFromSystemLanguages([lang]), lang).toBe('ar');
    }
  });

  it('maps every other first language to en', () => {
    for (const lang of ['en-US', 'fr-FR', 'en', 'arn-CL', 'fa-IR', '']) {
      expect(localeFromSystemLanguages([lang]), lang).toBe('en');
    }
  });

  it('uses only the first entry', () => {
    expect(localeFromSystemLanguages(['en-US', 'ar-SA'])).toBe('en');
    expect(localeFromSystemLanguages(['ar-SA', 'en-US'])).toBe('ar');
  });

  it('falls back to en for an empty or odd list', () => {
    expect(localeFromSystemLanguages([])).toBe('en');
    expect(localeFromSystemLanguages([undefined as unknown as string])).toBe('en');
  });
});

const dirs: string[] = [];
function tempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'majarra-locale-'));
  dirs.push(dir);
  return dir;
}
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

describe('openLocaleSettings', () => {
  it('on first run follows the system language and remembers it', () => {
    const dir = tempDir();
    expect(openLocaleSettings(dir, () => ['ar-SA']).get()).toBe('ar');
    // Windows changed later: the first-run choice stays until the person switches.
    expect(openLocaleSettings(dir, () => ['en-US']).get()).toBe('ar');
  });

  it('first run on a non-Arabic Windows is English', () => {
    expect(openLocaleSettings(tempDir(), () => ['fr-FR']).get()).toBe('en');
  });

  it('survives a system language lookup that throws', () => {
    const settings = openLocaleSettings(tempDir(), () => {
      throw new Error('no locale');
    });
    expect(settings.get()).toBe('en');
  });

  it('persists the switch across restarts', () => {
    const dir = tempDir();
    const first = openLocaleSettings(dir, () => ['ar-SA']);
    expect(first.set('en')).toBe('en');
    expect(first.get()).toBe('en');
    expect(openLocaleSettings(dir, () => ['ar-SA']).get()).toBe('en');
    expect(JSON.parse(readFileSync(join(dir, SETTINGS_FILE_NAME), 'utf8'))).toEqual({ locale: 'en' });
  });

  it('treats a corrupt or unknown settings file as first run', () => {
    for (const content of ['not json', '{"locale":"fr"}', '[]', 'null']) {
      const dir = tempDir();
      writeFileSync(join(dir, SETTINGS_FILE_NAME), content);
      expect(openLocaleSettings(dir, () => ['ar-AE']).get(), content).toBe('ar');
    }
  });

  it('creates the data folder when it does not exist yet', () => {
    const dir = join(tempDir(), 'nested', 'Majarra');
    openLocaleSettings(dir, () => ['en-US']).set('ar');
    expect(existsSync(join(dir, SETTINGS_FILE_NAME))).toBe(true);
  });

  it('keeps working for this session when the file cannot be written', () => {
    const dir = tempDir();
    writeFileSync(join(dir, 'file.txt'), 'a file, not a folder');
    // The data folder would sit under a plain file, so every write fails.
    const settings = openLocaleSettings(join(dir, 'file.txt', 'Majarra'), () => ['ar']);
    expect(settings.get()).toBe('ar');
    expect(settings.set('en')).toBe('en');
    expect(settings.get()).toBe('en');
  });
});
