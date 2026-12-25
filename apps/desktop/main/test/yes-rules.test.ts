import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { DEFAULT_YES_RULES } from '@majarra/shared';
import { openAutoReviewSettings, openYesRulesSettings } from '../src/yes-rules.js';

const dirs: string[] = [];
function dataDir(): string {
  const dir = mkdtempSync(path.join(tmpdir(), 'majarra-yes-'));
  dirs.push(dir);
  return dir;
}
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

describe('yes rules settings (P12-L1)', () => {
  it('starts at the defaults and keeps what the person saves', () => {
    const dir = dataDir();
    const settings = openYesRulesSettings(dir);
    expect(settings.get()).toEqual(DEFAULT_YES_RULES);
    const saved = settings.set({ ...DEFAULT_YES_RULES, send: 'ask', write: 'no_ask' });
    expect(saved.send).toBe('ask');
    expect(openYesRulesSettings(dir).get()).toEqual({ ...DEFAULT_YES_RULES, send: 'ask', write: 'no_ask' });
  });

  it('reads spend and passwords as ask whatever the file says, and a bad field as its default', () => {
    const dir = dataDir();
    writeFileSync(
      path.join(dir, 'settings.json'),
      JSON.stringify({ locale: 'en', yesRules: { send: 'no_ask', publish: 'maybe', spend: 'no_ask', password: 'no_ask' } }),
    );
    expect(openYesRulesSettings(dir).get()).toEqual({ ...DEFAULT_YES_RULES, send: 'no_ask' });
  });

  it('keeps the other settings in the file', () => {
    const dir = dataDir();
    writeFileSync(path.join(dir, 'settings.json'), JSON.stringify({ locale: 'ar' }));
    openYesRulesSettings(dir).set({ ...DEFAULT_YES_RULES, delete: 'ask' });
    const file = JSON.parse(readFileSync(path.join(dir, 'settings.json'), 'utf8')) as Record<string, unknown>;
    expect(file.locale).toBe('ar');
    expect((file.yesRules as Record<string, unknown>).delete).toBe('ask');
  });
});

describe('auto review setting (P12-L3)', () => {
  it('is off by default, saves, and reads anything but a stored true as off', () => {
    const dir = dataDir();
    expect(openAutoReviewSettings(dir).get()).toEqual({ enabled: false, allowLow: false });
    openAutoReviewSettings(dir).set({ enabled: true, allowLow: false });
    expect(openAutoReviewSettings(dir).get()).toEqual({ enabled: true, allowLow: false });
    expect(openAutoReviewSettings(dir).set({ enabled: true, allowLow: true })).toEqual({ enabled: true, allowLow: true });
    expect(openAutoReviewSettings(dir).get()).toEqual({ enabled: true, allowLow: true });
    expect(JSON.parse(readFileSync(path.join(dir, 'settings.json'), 'utf8')).yesRules).toBeUndefined();
    writeFileSync(path.join(dir, 'settings.json'), JSON.stringify({ autoReview: { enabled: 'yes' } }));
    expect(openAutoReviewSettings(dir).get()).toEqual({ enabled: false, allowLow: false });
  });
});
