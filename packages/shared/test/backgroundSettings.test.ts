import { describe, expect, it } from 'vitest';
import { BACKGROUND_ARG, DEFAULT_BACKGROUND_SETTINGS, LOGIN_ITEM_KINDS, backgroundSettingsSchema, ipcRequestSchemas } from '../src/index.js';

describe('background settings (P5-B6)', () => {
  it('is off by default and takes the two switches', () => {
    expect(DEFAULT_BACKGROUND_SETTINGS).toEqual({ keepWorking: false, startAtLogin: false });
    expect(backgroundSettingsSchema.parse({ keepWorking: true, startAtLogin: true })).toEqual({ keepWorking: true, startAtLogin: true });
    expect(LOGIN_ITEM_KINDS).toEqual(['windows', 'mac', 'none']);
    expect(BACKGROUND_ARG).toBe('--background');
  });

  it('refuses missing switches, non-booleans and extra keys', () => {
    expect(backgroundSettingsSchema.safeParse({ keepWorking: true }).success).toBe(false);
    expect(backgroundSettingsSchema.safeParse({ keepWorking: 'yes', startAtLogin: false }).success).toBe(false);
    expect(backgroundSettingsSchema.safeParse({ keepWorking: true, startAtLogin: false, loginItem: 'windows' }).success).toBe(false);
  });

  it('checks both channels', () => {
    expect(ipcRequestSchemas['settings.getBackground'].safeParse({}).success).toBe(true);
    expect(ipcRequestSchemas['settings.getBackground'].safeParse({ x: 1 }).success).toBe(false);
    expect(ipcRequestSchemas['settings.setBackground'].safeParse({ keepWorking: false, startAtLogin: false }).success).toBe(true);
  });
});
