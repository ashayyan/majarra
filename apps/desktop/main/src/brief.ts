import path from 'node:path';
import { briefDue, DEFAULT_BRIEF_SETTINGS, type Brief, type BriefSettings, type MorningBrief } from '@majarra/core';
import type { Locale } from '@majarra/shared';
import type { JobAlert } from './job-alerts.js';
import { SETTINGS_FILE_NAME, readSettingsFile, writeSettingsKey } from './locale.js';

/**
 * P12-G4: the morning brief. Off until the person turns it on; then once a day, at or after the set
 * local time, main makes it (no model, no tokens) and says it with one desktop notification of
 * counts only, and on the phone when pushes are on. The window shows the brief itself. Settings
 * and the day of the last brief are kept in settings.json.
 */

const KEY = 'morningBrief';
export const BRIEF_EVERY_MS = 5 * 60_000;
const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;

export interface BriefSettingsFile {
  get(): BriefSettings;
  set(settings: BriefSettings): BriefSettings;
  lastDay(): string | null;
  made(day: string): void;
}

export function openBriefSettings(dataDir: string): BriefSettingsFile {
  const file = path.join(dataDir, SETTINGS_FILE_NAME);
  const saved = readSettingsFile(file)?.[KEY];
  const record = typeof saved === 'object' && saved !== null ? (saved as Record<string, unknown>) : {};
  let settings: BriefSettings = {
    enabled: record.enabled === true,
    time: typeof record.time === 'string' && TIME.test(record.time) ? record.time : DEFAULT_BRIEF_SETTINGS.time,
  };
  let last: string | null = typeof record.lastDay === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(record.lastDay) ? record.lastDay : null;
  const write = () => writeSettingsKey(dataDir, file, KEY, { ...settings, lastDay: last });
  return {
    get: () => settings,
    set(next) {
      settings = { enabled: next.enabled, time: TIME.test(next.time) ? next.time : settings.time };
      write();
      return settings;
    },
    lastDay: () => last,
    made(day) {
      last = day;
      write();
    },
  };
}

const WORDS: Readonly<Record<Locale, { title: string; body: string }>> = Object.freeze({
  en: { title: 'Your morning brief', body: 'Meetings today: {m}. Mail with a deadline: {d}. Jobs waiting on you: {w}.' },
  ar: { title: 'موجزك الصباحي', body: 'اجتماعات اليوم: {m}. بريد بموعد نهائي: {d}. مهام تنتظرك: {w}.' },
});

/** Counts only: no meeting or mail title leaves the window. */
export function briefAlert(brief: Brief, locale: Locale): JobAlert {
  const words = WORDS[locale] ?? WORDS.en;
  return {
    title: words.title,
    body: words.body.replace('{m}', String(brief.meetings.length)).replace('{d}', String(brief.deadlines.length)).replace('{w}', String(brief.waiting)),
  };
}

export interface BriefLoopDeps {
  brief: Pick<MorningBrief, 'make'>;
  settings: BriefSettingsFile;
  notify: (alert: JobAlert, onClick: () => void) => void;
  focus: () => void;
  locale: () => Locale;
  toPhone?: (alert: JobAlert) => void;
  now?: () => Date;
  every?: number;
  setInterval?: (run: () => void, ms: number) => { unref?: () => void };
}

export interface BriefLoop {
  /** Look now: make and tell today's brief if it is due. */
  look(): Promise<void>;
  /** Today's brief, once made. */
  today(): Brief | null;
  /** Make today's brief now, whatever the time; it is not told again today. */
  makeNow(): Promise<Brief>;
}

export function startBrief(deps: BriefLoopDeps): BriefLoop {
  const now = deps.now ?? (() => new Date());
  let latest: Brief | null = null;
  let busy = false;
  const today = (): Brief | null => {
    if (!latest) return null;
    const d = now();
    const day = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    return latest.day === day ? latest : null;
  };
  const makeNow = async (): Promise<Brief> => {
    const brief = await deps.brief.make();
    latest = brief;
    deps.settings.made(brief.day);
    return brief;
  };
  const look = async (): Promise<void> => {
    if (busy || !briefDue(now(), deps.settings.get(), deps.settings.lastDay())) return;
    busy = true;
    try {
      const brief = await makeNow();
      const alert = briefAlert(brief, deps.locale());
      try {
        deps.toPhone?.(alert);
        deps.notify(alert, deps.focus);
      } catch {
        // The brief is still in the window.
      }
    } catch {
      // The next look tries again.
    } finally {
      busy = false;
    }
  };
  const timer = (deps.setInterval ?? setInterval)(() => void look(), deps.every ?? BRIEF_EVERY_MS);
  timer.unref?.();
  return { look, today, makeNow };
}
