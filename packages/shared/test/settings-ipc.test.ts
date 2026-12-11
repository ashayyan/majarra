import { describe, expect, it } from 'vitest';
import { IPC_CHANNEL_NAMES } from '../src/channels.js';
import { parseIpcRequest } from '../src/ipc.js';
import { LOCALES, localeSchema } from '../src/settings.js';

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
