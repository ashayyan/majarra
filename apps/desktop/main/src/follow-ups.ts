import path from 'node:path';
import type { FollowUp, FollowUpSeen } from '@majarra/core';
import type { Locale } from '@majarra/shared';
import { alertGoal, type JobAlert } from './job-alerts.js';
import { SETTINGS_FILE_NAME, readSettingsFile, writeSettingsKey } from './locale.js';

/**
 * P12-G2: once an hour Majarra looks for unfinished work (a job that has waited on the person for a
 * day, a chat whose last reply stopped with an error or at a cap a day ago) and tells the person
 * once per item: a desktop notification that opens the window, and the phone when pushes are on.
 * The words name the job's goal or the chat's title and why it is followed up, never a message.
 */

const SEEN_KEY = 'followUps';
/** How many raised items are remembered; the oldest are forgotten first. */
export const FOLLOW_UP_MEMORY = 500;
export const FOLLOW_UP_EVERY_MS = 60 * 60_000;

/** The raised items, in settings.json beside the language. A failed write keeps them for this session. */
export function openFollowUpSeen(dataDir: string): FollowUpSeen {
  const file = path.join(dataDir, SETTINGS_FILE_NAME);
  const saved = readSettingsFile(file)?.[SEEN_KEY];
  const list =
    typeof saved === 'object' && saved !== null && Array.isArray((saved as { seen?: unknown }).seen)
      ? (saved as { seen: unknown[] }).seen.filter((k): k is string => typeof k === 'string').slice(-FOLLOW_UP_MEMORY)
      : [];
  const keys = new Set(list);
  return {
    has: (key) => keys.has(key),
    add(key) {
      keys.delete(key);
      keys.add(key);
      while (keys.size > FOLLOW_UP_MEMORY) keys.delete(keys.values().next().value as string);
      writeSettingsKey(dataDir, file, SEEN_KEY, { seen: [...keys] });
    },
  };
}

const WORDS: Readonly<Record<Locale, Readonly<Record<FollowUp['kind'], string>>>> = Object.freeze({
  en: {
    job_waiting: 'Still waiting on you since yesterday. Open it to answer, or stop the job.',
    chat_stopped: 'The last reply stopped before it finished. Open the chat to try again.',
  },
  ar: {
    job_waiting: 'ما زالت تنتظرك منذ الأمس. افتحها لتجيب أو لتوقف المهمة.',
    chat_stopped: 'توقف آخر رد قبل أن يكتمل. افتح المحادثة لتحاول مرة أخرى.',
  },
});

/** The notification for one item, in the UI language. */
export function followUpAlert(item: FollowUp, locale: Locale): JobAlert {
  const words = WORDS[locale] ?? WORDS.en;
  return { title: alertGoal(item.title), body: words[item.kind] };
}

export interface FollowUpDeps {
  /** The items to raise now, each once (core FollowUps.due). */
  due: () => readonly FollowUp[];
  /** Show one notification; `onClick` brings the window forward. */
  notify: (alert: JobAlert, onClick: () => void) => void;
  focus: () => void;
  locale: () => Locale;
  /** Also tell the phone, with the title hidden unless the person chose to show it. Must not throw. */
  toPhone?: (alert: JobAlert) => void;
  every?: number;
  setInterval?: (run: () => void, ms: number) => { unref?: () => void };
}

/** Look now and then every hour. Never throws. */
export function startFollowUps(deps: FollowUpDeps): () => void {
  const look = (): void => {
    let items: readonly FollowUp[];
    try {
      items = deps.due();
    } catch {
      return;
    }
    for (const item of items) {
      try {
        const alert = followUpAlert(item, deps.locale());
        deps.toPhone?.(alert);
        deps.notify(alert, deps.focus);
      } catch {
        // One failed notification does not stop the others.
      }
    }
  };
  const timer = (deps.setInterval ?? setInterval)(look, deps.every ?? FOLLOW_UP_EVERY_MS);
  timer.unref?.();
  return look;
}
