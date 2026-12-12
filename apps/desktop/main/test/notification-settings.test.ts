import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { inQuietHours, openNotificationSettings } from '../src/notification-settings.js';
import { createDefaultHandlers } from '../src/handlers.js';

const dirs: string[] = [];
const dataDir = () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'majarra-notify-'));
  dirs.push(dir);
  return dir;
};
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

const at = (hh: number, mm = 0) => new Date(2026, 11, 12, hh, mm);

describe('notification settings (P12-F3)', () => {
  it('starts all on with no quiet hours, also over a broken file', () => {
    const dir = dataDir();
    writeFileSync(path.join(dir, 'settings.json'), '{"notifications": {"jobs": "yes"}}');
    const store = openNotificationSettings(dir);
    expect(store.get()).toEqual({ jobs: true, followUps: true, offers: true, brief: true, quiet: null });
    expect(store.allows('offers', at(3))).toBe(true);
  });

  it('saves next to the other settings and reads them back', () => {
    const dir = dataDir();
    writeFileSync(path.join(dir, 'settings.json'), '{"locale": "ar"}');
    const saved = { jobs: true, followUps: false, offers: false, brief: true, quiet: { from: '22:00', to: '07:00' } };
    openNotificationSettings(dir).set(saved);
    const file = JSON.parse(readFileSync(path.join(dir, 'settings.json'), 'utf8')) as Record<string, unknown>;
    expect(file.locale).toBe('ar');
    const store = openNotificationSettings(dir);
    expect(store.get()).toEqual(saved);
    expect(store.allows('followUps', at(12))).toBe(false);
    expect(store.allows('jobs', at(12))).toBe(true);
    expect(store.allows('jobs', at(23))).toBe(false);
  });

  it('reads quiet hours within a day and past midnight', () => {
    expect(inQuietHours(null, at(3))).toBe(false);
    const night = { from: '22:00', to: '07:00' };
    expect([at(21, 59), at(22), at(2), at(6, 59), at(7)].map((d) => inQuietHours(night, d))).toEqual([false, true, true, true, false]);
    const lunch = { from: '12:00', to: '13:30' };
    expect([at(11, 59), at(12), at(13, 29), at(13, 30)].map((d) => inQuietHours(lunch, d))).toEqual([false, true, true, false]);
  });

  it('answers both channels through the handlers', async () => {
    const store = openNotificationSettings(dataDir());
    const handlers = createDefaultHandlers({ appVersion: '0.0.0', notifications: store });
    const next = { jobs: false, followUps: true, offers: true, brief: false, quiet: null };
    expect(await handlers['settings.setNotifications'](next)).toEqual(next);
    expect(await handlers['settings.getNotifications']({})).toEqual(next);
    await expect(createDefaultHandlers({ appVersion: '0.0.0' })['settings.getNotifications']({})).rejects.toThrow();
  });
});
