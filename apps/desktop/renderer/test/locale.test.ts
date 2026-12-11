import { describe, expect, it, vi } from 'vitest';
import { BRIDGE_CHANNELS, initialLocale, readLocale, saveLocale, type MajarraBridge } from '../src/bridge';
import { createMockBridge } from '../src/mockBridge';

const bridgeReturning = (value: unknown): MajarraBridge => ({
  channels: BRIDGE_CHANNELS,
  invoke: vi.fn(async () => value),
});

describe('readLocale', () => {
  it('asks settings.getLocale with an empty payload', async () => {
    const bridge = bridgeReturning({ ok: true, data: { locale: 'en' } });
    await expect(readLocale(bridge)).resolves.toBe('en');
    expect(bridge.invoke).toHaveBeenCalledWith('settings.getLocale', {});
  });

  it('returns null for an error, a bad shape, an unknown locale or a rejected call', async () => {
    for (const answer of [
      { ok: false, error: { code: 'UNKNOWN_CHANNEL' } },
      { ok: true, data: { locale: 'fr' } },
      { ok: true, data: null },
      null,
      'ar',
    ]) {
      await expect(readLocale(bridgeReturning(answer))).resolves.toBeNull();
    }
    const throwing: MajarraBridge = { channels: BRIDGE_CHANNELS, invoke: vi.fn(async () => Promise.reject(new Error('x'))) };
    await expect(readLocale(throwing)).resolves.toBeNull();
  });
});

describe('saveLocale', () => {
  it('sends { locale } on settings.setLocale and reports success', async () => {
    const bridge = bridgeReturning({ ok: true, data: { locale: 'ar' } });
    await expect(saveLocale(bridge, 'ar')).resolves.toBe(true);
    expect(bridge.invoke).toHaveBeenCalledWith('settings.setLocale', { locale: 'ar' });
  });

  it('reports failure without throwing', async () => {
    await expect(saveLocale(bridgeReturning({ ok: false, error: { code: 'INTERNAL' } }), 'en')).resolves.toBe(false);
    const throwing: MajarraBridge = { channels: BRIDGE_CHANNELS, invoke: vi.fn(async () => Promise.reject(new Error('x'))) };
    await expect(saveLocale(throwing, 'en')).resolves.toBe(false);
  });
});

describe('mock bridge locale', () => {
  it('starts in Arabic by default, or in the locale it is given', async () => {
    await expect(readLocale(createMockBridge())).resolves.toBe('ar');
    await expect(readLocale(createMockBridge({ locale: 'en' }))).resolves.toBe('en');
  });

  it('remembers a switch', async () => {
    const bridge = createMockBridge();
    await expect(saveLocale(bridge, 'en')).resolves.toBe(true);
    await expect(readLocale(bridge)).resolves.toBe('en');
    expect(bridge.locale()).toBe('en');
  });

  it('rejects unknown locales and extra fields, like main', async () => {
    const bridge = createMockBridge();
    for (const payload of [{ locale: 'fr' }, { locale: 'en', dir: 'ltr' }, {}]) {
      await expect(bridge.invoke('settings.setLocale', payload as { locale: 'en' })).resolves.toMatchObject({
        ok: false,
        error: { code: 'INVALID_PAYLOAD' },
      });
    }
    expect(bridge.locale()).toBe('ar');
  });
});

describe('initialLocale', () => {
  it('uses the locale main answers', async () => {
    await expect(initialLocale(createMockBridge({ locale: 'en' }))).resolves.toBe('en');
  });

  it('stays Arabic with no bridge or no answer (older preload)', async () => {
    await expect(initialLocale(null)).resolves.toBe('ar');
    await expect(initialLocale(bridgeReturning({ ok: false, error: { code: 'UNKNOWN_CHANNEL' } }))).resolves.toBe('ar');
  });
});
