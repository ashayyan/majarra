import { describe, expect, it } from 'vitest';
import { IPC_CHANNEL_NAMES } from '../src/channels.js';
import { parseIpcRequest } from '../src/ipc.js';
import { LOCALES, ONBOARDING_STEPS, botToBotSettingSchema, localeSchema, onboardingStateSchema } from '../src/settings.js';
import * as indexExports from '../src/index.js';

describe('UI locale (D21)', () => {
  it('is Arabic or English only', () => {
    expect([...LOCALES]).toEqual(['ar', 'en']);
    expect(localeSchema.safeParse('ar').success).toBe(true);
    expect(localeSchema.safeParse('en').success).toBe(true);
    for (const v of ['fr', 'AR', 'ar-SA', '', null, 1]) expect(localeSchema.safeParse(v).success).toBe(false);
  });
});

describe('settings.getLocale request', () => {
  it('is allowlisted', () => {
    expect(IPC_CHANNEL_NAMES).toContain('settings.getLocale');
  });

  it('takes an empty object', () => {
    expect(parseIpcRequest('settings.getLocale', {})).toEqual({
      ok: true,
      channel: 'settings.getLocale',
      payload: {},
    });
  });

  it('rejects anything else', () => {
    for (const payload of [undefined, null, 'ar', { locale: 'ar' }]) {
      const r = parseIpcRequest('settings.getLocale', payload);
      expect(r.ok).toBe(false);
      if (!r.ok) expect(r.error.code).toBe('INVALID_PAYLOAD');
    }
  });
});

describe('settings.setLocale request', () => {
  it('is allowlisted', () => {
    expect(IPC_CHANNEL_NAMES).toContain('settings.setLocale');
  });

  it('accepts ar and en', () => {
    for (const locale of ['ar', 'en'] as const) {
      expect(parseIpcRequest('settings.setLocale', { locale })).toEqual({
        ok: true,
        channel: 'settings.setLocale',
        payload: { locale },
      });
    }
  });

  it('rejects missing, unknown or extra fields', () => {
    const bad: unknown[] = [
      undefined,
      null,
      {},
      'ar',
      { locale: 'fr' },
      { locale: 'ar-SA' },
      { locale: 'AR' },
      { locale: '' },
      { locale: 1 },
      { locale: 'en', dir: 'ltr' },
    ];
    for (const payload of bad) {
      const r = parseIpcRequest('settings.setLocale', payload);
      expect(r.ok).toBe(false);
      if (!r.ok) expect(r.error.code).toBe('INVALID_PAYLOAD');
    }
  });
});

describe('onboarding state (P5-F2)', () => {
  it('has the four first-run steps in order', () => {
    expect([...ONBOARDING_STEPS]).toEqual(['meet', 'engine', 'team', 'message']);
  });

  it('settings.getOnboarding is allowlisted and takes an empty object only', () => {
    expect(IPC_CHANNEL_NAMES).toContain('settings.getOnboarding');
    expect(parseIpcRequest('settings.getOnboarding', {})).toEqual({ ok: true, channel: 'settings.getOnboarding', payload: {} });
    for (const payload of [undefined, null, { done: true }]) {
      expect(parseIpcRequest('settings.getOnboarding', payload).ok).toBe(false);
    }
  });

  it('settings.setOnboarding takes exactly { done, step }', () => {
    expect(IPC_CHANNEL_NAMES).toContain('settings.setOnboarding');
    for (const step of ONBOARDING_STEPS) {
      for (const done of [true, false]) {
        expect(parseIpcRequest('settings.setOnboarding', { done, step })).toEqual({
          ok: true,
          channel: 'settings.setOnboarding',
          payload: { done, step },
        });
      }
    }
    const bad: unknown[] = [
      undefined,
      null,
      {},
      { done: true },
      { step: 'meet' },
      { done: 'yes', step: 'meet' },
      { done: true, step: 'tour' },
      { done: true, step: 2 },
      { done: true, step: 'meet', extra: 1 },
    ];
    for (const payload of bad) {
      const r = parseIpcRequest('settings.setOnboarding', payload);
      expect(r.ok, JSON.stringify(payload)).toBe(false);
      if (!r.ok) expect(r.error.code).toBe('INVALID_PAYLOAD');
    }
  });

  it('the state schema is strict and exported from the index', () => {
    expect(onboardingStateSchema.safeParse({ done: false, step: 'team' }).success).toBe(true);
    expect(onboardingStateSchema.safeParse({ done: false, step: 'team', x: 1 }).success).toBe(false);
    expect(indexExports.onboardingStateSchema).toBe(onboardingStateSchema);
  });
});

describe('bots bringing each other in (P12-H5)', () => {
  it('settings.getBotToBot takes an empty object only', () => {
    expect(IPC_CHANNEL_NAMES).toContain('settings.getBotToBot');
    expect(parseIpcRequest('settings.getBotToBot', {}).ok).toBe(true);
    for (const payload of [undefined, null, { on: true }]) {
      expect(parseIpcRequest('settings.getBotToBot', payload).ok).toBe(false);
    }
  });

  it('settings.setBotToBot takes exactly { on }', () => {
    expect(IPC_CHANNEL_NAMES).toContain('settings.setBotToBot');
    for (const on of [true, false]) {
      expect(parseIpcRequest('settings.setBotToBot', { on })).toEqual({
        ok: true,
        channel: 'settings.setBotToBot',
        payload: { on },
      });
    }
    for (const payload of [undefined, null, {}, { on: 'yes' }, { on: 1 }, { on: true, x: 1 }]) {
      expect(parseIpcRequest('settings.setBotToBot', payload).ok, JSON.stringify(payload)).toBe(false);
    }
    expect(indexExports.botToBotSettingSchema).toBe(botToBotSettingSchema);
  });
});
