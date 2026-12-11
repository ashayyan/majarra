import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { SETTINGS_FILE_NAME, openLocaleSettings } from '../src/locale.js';
import { openOnboardingSettings } from '../src/onboarding.js';

const dirs: string[] = [];
function tempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'majarra-onboarding-'));
  dirs.push(dir);
  return dir;
}
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});
const saved = (dir: string): unknown => JSON.parse(readFileSync(join(dir, SETTINGS_FILE_NAME), 'utf8'));

describe('openOnboardingSettings (P5-F2)', () => {
  it('a fresh profile starts at the first step, not done', () => {
    expect(openOnboardingSettings(tempDir()).get()).toEqual({ done: false, step: 'meet' });
  });

  it('is fresh even after main saved the first-run language (opened first, as main does)', () => {
    const dir = tempDir();
    const onboarding = openOnboardingSettings(dir);
    openLocaleSettings(dir, () => ['ar-SA']).get();
    expect(onboarding.get()).toEqual({ done: false, step: 'meet' });
  });

  it('a saved language alone is still a profile that has not seen the welcome', () => {
    const dir = tempDir();
    writeFileSync(join(dir, SETTINGS_FILE_NAME), JSON.stringify({ locale: 'en' }));
    expect(openOnboardingSettings(dir).get()).toEqual({ done: false, step: 'meet' });
  });

  it('remembers the step across restarts, so a closed window resumes there', () => {
    const dir = tempDir();
    expect(openOnboardingSettings(dir).set({ done: false, step: 'team' })).toEqual({ done: false, step: 'team' });
    expect(openOnboardingSettings(dir).get()).toEqual({ done: false, step: 'team' });
  });

  it('once done, stays done', () => {
    const dir = tempDir();
    openOnboardingSettings(dir).set({ done: true, step: 'message' });
    expect(openOnboardingSettings(dir).get()).toEqual({ done: true, step: 'message' });
  });

  it('keeps the saved language when it writes, and the language keeps onboarding', () => {
    const dir = tempDir();
    const locale = openLocaleSettings(dir, () => ['ar-SA']);
    const onboarding = openOnboardingSettings(dir);
    locale.get();
    onboarding.set({ done: false, step: 'engine' });
    expect(saved(dir)).toEqual({ locale: 'ar', onboarding: { done: false, step: 'engine' } });
    locale.set('en');
    expect(saved(dir)).toEqual({ locale: 'en', onboarding: { done: false, step: 'engine' } });
  });

  it('treats a broken onboarding value like a missing one', () => {
    for (const onboarding of ['done', { done: 'yes', step: 'meet' }, { done: true, step: 'tour' }, null]) {
      const dir = tempDir();
      writeFileSync(join(dir, SETTINGS_FILE_NAME), JSON.stringify({ onboarding }));
      expect(openOnboardingSettings(dir).get(), JSON.stringify(onboarding)).toEqual({ done: false, step: 'meet' });
    }
  });

  it('keeps working for this session when the file cannot be written', () => {
    const dir = tempDir();
    writeFileSync(join(dir, 'file.txt'), 'a file, not a folder');
    const settings = openOnboardingSettings(join(dir, 'file.txt', 'Majarra'));
    expect(settings.set({ done: true, step: 'team' })).toEqual({ done: true, step: 'team' });
    expect(settings.get()).toEqual({ done: true, step: 'team' });
  });
});
