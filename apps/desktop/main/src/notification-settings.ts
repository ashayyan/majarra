import path from 'node:path';
import {
  DEFAULT_NOTIFICATION_SETTINGS,
  notificationSettingsSchema,
  type NotificationSettings,
  type NotifyKind,
} from '@majarra/shared';
import { SETTINGS_FILE_NAME, readSettingsFile, writeSettingsKey } from './locale.js';

export interface NotificationSettingsStore {
  get(): NotificationSettings;
  /** Save them and return them. A failed write keeps them for this session only. */
  set(settings: NotificationSettings): NotificationSettings;
  /** Whether a notification of this kind shows on this PC at `now` (local time). */
  allows(kind: NotifyKind, now: Date): boolean;
}

const SETTINGS_KEY = 'notifications';

const minutesOf = (hhmm: string): number => {
  const [h, m] = hhmm.split(':');
  return Number(h) * 60 + Number(m);
};

/** True when `now` (local) falls in quiet hours; `from` after `to` runs past midnight. */
export function inQuietHours(quiet: NotificationSettings['quiet'], now: Date): boolean {
  if (!quiet) return false;
  const at = now.getHours() * 60 + now.getMinutes();
  const from = minutesOf(quiet.from);
  const to = minutesOf(quiet.to);
  return from < to ? at >= from && at < to : at >= from || at < to;
}

/**
 * P12-F3: which moments show a notification on this PC, in `dataDir/settings.json` next to the
 * UI language. No saved value (a new profile, or a missing or broken file) means all on and no
 * quiet hours. Only desktop notifications follow it; the phone has its own switch.
 */
export function openNotificationSettings(dataDir: string): NotificationSettingsStore {
  const file = path.join(dataDir, SETTINGS_FILE_NAME);
  const parsed = notificationSettingsSchema.safeParse(readSettingsFile(file)?.[SETTINGS_KEY]);
  let current: NotificationSettings = parsed.success ? parsed.data : { ...DEFAULT_NOTIFICATION_SETTINGS };
  return {
    get: () => ({ ...current }),
    set(settings) {
      current = { ...settings };
      writeSettingsKey(dataDir, file, SETTINGS_KEY, current);
      return { ...current };
    },
    allows: (kind, now) => current[kind] && !inQuietHours(current.quiet, now),
  };
}
