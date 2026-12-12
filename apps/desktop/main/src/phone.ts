import path from 'node:path';
import {
  PHONE_SERVER_DEFAULT,
  phoneSettingsSchema,
  type JobView,
  type Locale,
  type PhoneErrorCode,
  type PhoneSettings,
} from '@majarra/shared';
import { phoneAnswerable, phoneBlockKey, type PhoneAnswerMessage, type PhoneAnswers } from '@majarra/core';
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
  /** P12-G3: one button that answers the job's decision with what is ready. */
  readonly answer?: { readonly label: string; readonly token: string };
}

/** Sends one push; rejects with an error that carries a PhoneErrorCode in `code`. */
export type PhoneSender = (target: { server: string; topic: string }, push: PhonePushRequest) => Promise<void>;

export interface PhoneDeps {
  readonly settings: PhoneSettingsStore;
  readonly send: PhoneSender;
  readonly locale: () => Locale;
  /** Told the code of a push that failed. Never the topic or the words. */
  readonly onFailure?: (code: PhoneErrorCode) => void;
  /**
   * P12-G3: decisions answered from the phone. `answers` hands out one-use tokens for the buttons,
   * `poll` reads the answers topic, and `answerJob` answers the job with its ready answer only if
   * it still waits on that same block. Without them, pushes carry no button.
   */
  readonly answers?: PhoneAnswers;
  readonly poll?: (target: { server: string; topic: string }, since: string | null) => Promise<{ messages: PhoneAnswerMessage[]; last: string | null }>;
  readonly answerJob?: (jobId: string, blockKey: string) => boolean;
  /** Counts only: never a token, a topic or a job's words. */
  readonly log?: (entry: { readonly event: string; readonly [key: string]: unknown }) => void;
}

const ANSWER_LABEL: Readonly<Record<Locale, string>> = Object.freeze({ en: 'Go with what is ready', ar: '\u0627\u0645\u0636\u0650 \u0628\u0645\u0627 \u062c\u064f\u0647\u0651\u0632' });

/** The words a job hears when its decision is answered from the phone. */
export const PHONE_ANSWER_TEXT = 'Yes, go ahead with what you prepared. (Answered from my phone.)';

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
  /**
   * P12-G3: read the answers topic once and answer the jobs whose buttons were pressed. Does
   * nothing while pushes are off or no button waits. Resolves how many jobs it answered; never throws.
   */
  checkAnswers(): Promise<number>;
}

export function createPhone(deps: PhoneDeps): Phone {
  const target = () => {
    const s = deps.settings.get();
    return { server: s.server, topic: s.topic };
  };
  let since: string | null = null;
  let checking = false;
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
        const alerted = phoneAlert(job, deps.locale(), settings.showGoal);
        if (!alerted) return;
        let push: PhonePushRequest = alerted;
        if (deps.answers && deps.answerJob && job.status === 'blocked' && job.block && phoneAnswerable(job.block)) {
          const token = deps.answers.offer(job.id, phoneBlockKey(job.block));
          push = { ...alerted, answer: { label: ANSWER_LABEL[deps.locale()] ?? ANSWER_LABEL.en, token } };
        } else deps.answers?.drop(job.id);
        deps.send(target(), push).catch((error: unknown) => deps.onFailure?.(phoneErrorCode(error)));
      } catch {
        // A push that could not be built is not the job's problem.
      }
    },
    async checkAnswers() {
      const { answers, poll, answerJob } = deps;
      if (!answers || !poll || !answerJob || checking) return 0;
      if (!deps.settings.get().enabled || answers.waiting === 0) return 0;
      checking = true;
      let answered = 0;
      try {
        const read = await poll(target(), since);
        since = read.last ?? since;
        for (const m of read.messages) {
          const offer = answers.take(m.text);
          if (offer && answerJob(offer.jobId, offer.blockKey)) answered += 1;
        }
        deps.log?.({ event: 'phone-answers', read: read.messages.length, answered });
      } catch {
        deps.log?.({ event: 'phone-answers-failed' });
      } finally {
        checking = false;
      }
      return answered;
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
