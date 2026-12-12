import { describe, expect, it } from 'vitest';
import { DEFAULT_NOTIFICATION_SETTINGS, notificationSettingsSchema } from '../src/index.js';

describe('notification settings (P12-F3)', () => {
  it('takes the four switches and quiet hours, or none', () => {
    expect(notificationSettingsSchema.parse(DEFAULT_NOTIFICATION_SETTINGS)).toEqual(DEFAULT_NOTIFICATION_SETTINGS);
    const night = { ...DEFAULT_NOTIFICATION_SETTINGS, quiet: { from: '22:00', to: '07:00' } };
    expect(notificationSettingsSchema.parse(night)).toEqual(night);
  });

  it('refuses bad times, equal times, missing switches and extra keys', () => {
    for (const quiet of [{ from: '24:00', to: '07:00' }, { from: '7:00', to: '08:00' }, { from: '22:00', to: '22:00' }]) {
      expect(notificationSettingsSchema.safeParse({ ...DEFAULT_NOTIFICATION_SETTINGS, quiet }).success).toBe(false);
    }
    const missing: Record<string, unknown> = { ...DEFAULT_NOTIFICATION_SETTINGS };
    delete missing.offers;
    expect(notificationSettingsSchema.safeParse(missing).success).toBe(false);
    expect(notificationSettingsSchema.safeParse({ ...DEFAULT_NOTIFICATION_SETTINGS, sound: true }).success).toBe(false);
  });
});
