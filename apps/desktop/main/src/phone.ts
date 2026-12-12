import path from 'node:path';
import {
  PHONE_SERVER_DEFAULT,
  phoneSettingsSchema,
  type JobView,
  type Locale,
  type PhoneErrorCode,
  type PhoneSettings,
} from '@majarra/shared';
import { SETTINGS_FILE_NAME, readSettingsFile, writeSettingsKey } from './locale.js';
import { jobAlert, type JobAlert } from './job-alerts.js';

/**
 * Job news on the person's phone (P11-B2). The settings live in `dataDir/settings.json` next to the
 * UI language. Pushes go out at the same moments as the desktop notification (a job that waits on
 * the person, finishes or fails while Majarra is not in front), with the same words, and with the
 * goal swapped for "Majarra" unless the person chose to show it.
 */

const SETTINGS_KEY = 'phone';

export interface PhoneChoice {
  readonly enabled: boolean;
  readonly server: string;
  readonly showGoal: boolean;
  readonly newTopic?: boolean;
}

export interface PhoneSettingsStore {
  get(): PhoneSettings;
  /** Save and return the settings. A failed write keeps them for this session only. */
  set(choice: PhoneChoice): PhoneSettings;
}

/** Read once when opened. No saved settings, or broken ones: off, ntfy.sh, a new topic, no goal. */
export function openPhoneSettings(dataDir: string, makeTopic: () => string): PhoneSettingsStore {
  const file = path.join(dataDir, SETTINGS_FILE_NAME);
  const parsed = phoneSettingsSchema.safeParse(readSettingsFile(file)?.[SETTINGS_KEY]);
  let current: PhoneSettings = parsed.success
    ? parsed.data
    : { enabled: false, server: PHONE_SERVER_DEFAULT, topic: makeTopic(), showGoal: false };
  return {
    get: () => ({ ...current }),
    set(choice) {
      const server = new URL(choice.server).origin;
      current = {
        enabled: choice.enabled,
        server,
        topic: choice.newTopic ? makeTopic() : current.topic,
        showGoal: choice.showGoal,
      };
      writeSettingsKey(dataDir, file, SETTINGS_KEY, current);
      return { ...current };
    },
  };
}

export interface PhonePushRequest {
  readonly title: string;
  readonly body: string;
  readonly urgent?: boolean;
}

/** Sends one push; rejects with an error that carries a PhoneErrorCode in `code`. */
export type PhoneSender = (target: { server: string; topic: string }, push: PhonePushRequest) => Promise<void>;

export interface PhoneDeps {
  readonly settings: PhoneSettingsStore;
  readonly send: PhoneSender;
  readonly locale: () => Locale;
  /** Told the code of a push that failed. Never the topic or the words. */
  readonly onFailure?: (code: PhoneErrorCode) => void;
}

const TEST_WORDS: Readonly<Record<Locale, PhonePushRequest>> = Object.freeze({
  en: { title: 'Majarra', body: 'This phone will hear when a job waits on you, finishes or stops.' },
  ar: { title: 'مجرة', body: 'سيصل إلى هذا الهاتف خبر كل مهمة تنتظرك أو تنتهي أو تتوقف.' },
});

/** The push for a job in that moment, or null when there is nothing to tell. */
export function phoneAlert(job: JobView, locale: Locale, showGoal: boolean): PhonePushRequest | null {
  const alert: JobAlert | null = jobAlert(job, locale);
  if (!alert) return null;
  return {
    title: showGoal ? alert.title : (TEST_WORDS[locale] ?? TEST_WORDS.en).title,
    body: alert.body,
    urgent: job.status === 'blocked',
  };
}

const PHONE_CODES: readonly string[] = ['PHONE_UNREACHABLE', 'PHONE_REFUSED', 'PHONE_TIMEOUT'];

export function phoneErrorCode(error: unknown): PhoneErrorCode {
  const code = typeof error === 'object' && error !== null ? (error as { code?: unknown }).code : undefined;
  return typeof code === 'string' && PHONE_CODES.includes(code) ? (code as PhoneErrorCode) : 'PHONE_UNREACHABLE';
}

export interface Phone {
  get(): PhoneSettings;
  set(choice: PhoneChoice): PhoneSettings;
  /** Send the test push now, on or off. Rejects with a PhoneErrorCode carried in `code`. */
  test(): Promise<void>;
  /** Push this job's moment if pushes are on. Never throws and never waits. */
  alert(job: JobView): void;
  /** Push a follow-up (P12-G2) if pushes are on; its title is hidden unless chosen. Never throws. */
  notice(alert: JobAlert): void;
}

export function createPhone(deps: PhoneDeps): Phone {
  const target = () => {
    const s = deps.settings.get();
    return { server: s.server, topic: s.topic };
  };
  return {
    get: () => deps.settings.get(),
    set: (choice) => deps.settings.set(choice),
    async test() {
      try {
        await deps.send(target(), TEST_WORDS[deps.locale()] ?? TEST_WORDS.en);
      } catch (error) {
        throw Object.assign(new Error('Phone push failed'), { code: phoneErrorCode(error) });
      }
    },
    alert(job) {
      try {
        const settings = deps.settings.get();
        if (!settings.enabled) return;
        const push = phoneAlert(job, deps.locale(), settings.showGoal);
        if (!push) return;
        deps.send(target(), push).catch((error: unknown) => deps.onFailure?.(phoneErrorCode(error)));
      } catch {
        // A push that could not be built is not the job's problem.
      }
    },
    notice(alert) {
      try {
        const settings = deps.settings.get();
        if (!settings.enabled) return;
        const locale = deps.locale();
        const push = { title: settings.showGoal ? alert.title : (TEST_WORDS[locale] ?? TEST_WORDS.en).title, body: alert.body };
        deps.send(target(), push).catch((error: unknown) => deps.onFailure?.(phoneErrorCode(error)));
      } catch {
        // A push that could not be built is nobody's problem.
      }
    },
  };
}
