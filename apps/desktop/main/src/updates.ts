import path from 'node:path';
import {
  RELEASE_VERSION_PATTERN,
  UPDATE_CHECK_INTERVAL_MS,
  UPDATE_REPOSITORY,
  isNewerRelease,
  releasePageUrl,
  type Locale,
  type UpdateState,
  type UpdateStatus,
} from '@majarra/shared';
import type { JobAlert } from './job-alerts.js';
import { SETTINGS_FILE_NAME, readSettingsFile, writeSettingsKey } from './locale.js';

/**
 * P5-B3: checking for a newer Majarra, notify mode (macOS, Linux, and any build that cannot update
 * itself; the Windows installer updates itself, see auto-update.ts). On by default for a release
 * build; the person can turn it off in Settings. A little after start and every 6 hours, main asks
 * GitHub's public API for the newest *published* release of Majarra's own repository (drafts and
 * pre-releases never show there) and compares its version with this build's. A newer one is told
 * once, by one desktop notification, and shown in Settings with a button that opens its release
 * page in the person's own browser.
 *
 * Nothing is downloaded or installed here: the person runs the download from the release page
 * themselves. Only the tag name of GitHub's answer is read: the release's notes and file links are
 * never used, and every address opened is built from the checked version number.
 */

const KEY = 'updates';
const LATEST_URL = `https://api.github.com/repos/${UPDATE_REPOSITORY}/releases/latest`;
/** First automatic check, after start, so it never slows the window opening. */
export const FIRST_CHECK_DELAY_MS = 60_000;
const TIMEOUT_MS = 15_000;
/** GitHub's release answer is a few KB; anything far bigger is not one. */
const MAX_ANSWER_BYTES = 512 * 1024;

type Fetch = (url: string, init: RequestInit) => Promise<Response>;

export interface UpdateSettingsFile {
  check(): boolean;
  setCheck(on: boolean): void;
  /** The newest version a notification was shown for, so each version is told once. */
  notified(): string | null;
  setNotified(version: string): void;
}

/**
 * `defaultOn`: whether updates are on when the person never chose (2026-12-17: on for a release
 * build). A choice they made, on or off, is kept.
 */
export function openUpdateSettings(dataDir: string, defaultOn: boolean): UpdateSettingsFile {
  const file = path.join(dataDir, SETTINGS_FILE_NAME);
  const saved = readSettingsFile(file)?.[KEY];
  const record = typeof saved === 'object' && saved !== null ? (saved as Record<string, unknown>) : {};
  let check = typeof record.check === 'boolean' ? record.check : defaultOn;
  let notified = typeof record.notified === 'string' && RELEASE_VERSION_PATTERN.test(record.notified) ? record.notified : null;
  const write = () => writeSettingsKey(dataDir, file, KEY, { check, notified });
  return {
    check: () => check,
    setCheck(on) {
      check = on;
      write();
    },
    notified: () => notified,
    setNotified(version) {
      notified = version;
      write();
    },
  };
}

/**
 * The version in GitHub's "latest release" answer, or null when the answer is not a published,
 * stable release with a plain `vX.Y.Z` tag. Nothing else in the answer is read.
 */
export function releaseVersionOf(answer: unknown): string | null {
  if (typeof answer !== 'object' || answer === null) return null;
  const record = answer as Record<string, unknown>;
  if (record.draft !== false || record.prerelease !== false) return null;
  if (typeof record.tag_name !== 'string') return null;
  const m = /^v(.+)$/.exec(record.tag_name);
  const version = m?.[1];
  return version !== undefined && RELEASE_VERSION_PATTERN.test(version) ? version : null;
}

export type UpdateLogEvent =
  | { event: 'update-check'; outcome: 'current' | 'available' | 'none-published' | 'downloading' | 'ready' }
  | { event: 'update-check-failed'; reason: 'network' | 'status' | 'answer' | 'download' };

/** What main and the IPC handlers need from either mode. */
export interface Updates {
  status(): UpdateStatus;
  start(): void;
  stop(): void;
  setCheck(on: boolean): Promise<UpdateStatus>;
  checkNow(options?: { automatic: boolean }): Promise<UpdateStatus>;
  openPage(): Promise<{ opened: boolean }>;
  restart(): { restarting: boolean };
  later(): UpdateStatus;
  /** Called with the whole status on every change, for the window's updates.changed push. */
  onChange(listener: (status: UpdateStatus) => void): void;
}

/** Shared timer plumbing for both modes. */
export interface UpdateTimers {
  now?: () => number;
  setTimer?: (fn: () => void, ms: number) => unknown;
  clearTimer?: (handle: unknown) => void;
}

export interface UpdateCheckerDeps extends UpdateTimers {
  settings: UpdateSettingsFile;
  /** This build's version (app.getVersion()). */
  currentVersion: string;
  fetch: Fetch;
  /** Opens an https address in the person's default browser. */
  openExternal: (url: string) => Promise<void> | void;
  /** One desktop notification; the caller applies quiet hours. A click brings Majarra forward. */
  notify: (alert: JobAlert) => void;
  locale: () => Locale;
  log: (event: UpdateLogEvent) => void;
}

const WORDS: Readonly<Record<Locale, { title: string; body: (v: string) => string }>> = {
  en: {
    title: 'A new Majarra is out',
    body: (v) => `Version ${v} is ready. Open Settings to see it and download it.`,
  },
  ar: {
    title: 'نسخة جديدة من مجرة متاحة',
    body: (v) => `النسخة ${v} جاهزة. افتح الإعدادات لتراها وتنزّلها.`,
  },
};

export class UpdateChecker implements Updates {
  private state: UpdateState;
  private latest: string | null = null;
  private checkedAt: number | null = null;
  private inFlight: Promise<UpdateStatus> | null = null;
  private timer: unknown = null;
  private stopped = false;
  private listener: ((status: UpdateStatus) => void) | null = null;
  private readonly now: () => number;
  private readonly setTimer: (fn: () => void, ms: number) => unknown;
  private readonly clearTimer: (handle: unknown) => void;

  constructor(private readonly deps: UpdateCheckerDeps) {
    this.state = deps.settings.check() ? 'current' : 'off';
    this.now = deps.now ?? Date.now;
    this.setTimer = deps.setTimer ?? ((fn, ms) => setTimeout(fn, ms));
    this.clearTimer = deps.clearTimer ?? ((handle) => clearTimeout(handle as ReturnType<typeof setTimeout>));
  }

  status(): UpdateStatus {
    return {
      check: this.deps.settings.check(),
      state: this.state,
      mode: 'notify',
      current: this.deps.currentVersion,
      latest: this.latest,
      progress: null,
      notice: false,
      checkedAt: this.checkedAt,
    };
  }

  onChange(listener: (status: UpdateStatus) => void): void {
    this.listener = listener;
  }

  /** Notify mode installs nothing itself. */
  restart(): { restarting: boolean } {
    return { restarting: false };
  }

  later(): UpdateStatus {
    return this.status();
  }

  private changed(): void {
    this.listener?.(this.status());
  }

  /** Starts the regular check if it is on; the first one runs a minute after start. */
  start(): void {
    this.schedule(FIRST_CHECK_DELAY_MS);
  }

  stop(): void {
    this.stopped = true;
    this.cancelTimer();
  }

  async setCheck(on: boolean): Promise<UpdateStatus> {
    this.deps.settings.setCheck(on);
    if (!on) {
      this.cancelTimer();
      if (this.state !== 'checking' && this.checkedAt === null) this.state = 'off';
      this.changed();
      return this.status();
    }
    return this.checkNow({ automatic: false });
  }

  /** One check now. A check already under way is shared, never doubled. */
  checkNow({ automatic }: { automatic: boolean } = { automatic: false }): Promise<UpdateStatus> {
    if (this.inFlight) return this.inFlight;
    this.state = 'checking';
    this.changed();
    const run = this.runCheck(automatic).finally(() => {
      this.changed();
      this.inFlight = null;
      if (this.deps.settings.check()) this.schedule(UPDATE_CHECK_INTERVAL_MS);
    });
    this.inFlight = run;
    return run;
  }

  /** Opens the newer version's release page. Only when one was found; the address is built here. */
  async openPage(): Promise<{ opened: boolean }> {
    if (this.state !== 'available' || this.latest === null) return { opened: false };
    const url = releasePageUrl(this.latest);
    if (url === null) return { opened: false };
    await this.deps.openExternal(url);
    return { opened: true };
  }

  private async runCheck(automatic: boolean): Promise<UpdateStatus> {
    const latest = await this.fetchLatest();
    this.checkedAt = this.now();
    if (latest === 'failed') {
      this.state = 'failed';
      return this.status();
    }
    if (latest === null) {
      this.latest = null;
      this.state = 'current';
      this.deps.log({ event: 'update-check', outcome: 'none-published' });
      return this.status();
    }
    this.latest = latest;
    const newer = isNewerRelease(latest, this.deps.currentVersion);
    this.state = newer ? 'available' : 'current';
    this.deps.log({ event: 'update-check', outcome: newer ? 'available' : 'current' });
    if (newer && automatic && this.deps.settings.notified() !== latest) {
      this.deps.settings.setNotified(latest);
      const words = WORDS[this.deps.locale()];
      this.deps.notify({ title: words.title, body: words.body(latest) });
    }
    return this.status();
  }

  /** The newest published version, null when none is published, or 'failed'. */
  private async fetchLatest(): Promise<string | null | 'failed'> {
    let response: Response;
    try {
      response = await this.deps.fetch(LATEST_URL, {
        method: 'GET',
        headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'Majarra' },
        redirect: 'error',
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
    } catch {
      this.deps.log({ event: 'update-check-failed', reason: 'network' });
      return 'failed';
    }
    // No published release yet: nothing to offer.
    if (response.status === 404) return null;
    if (!response.ok) {
      this.deps.log({ event: 'update-check-failed', reason: 'status' });
      return 'failed';
    }
    let answer: unknown;
    try {
      const text = await response.text();
      if (text.length > MAX_ANSWER_BYTES) throw new Error('too big');
      answer = JSON.parse(text);
    } catch {
      this.deps.log({ event: 'update-check-failed', reason: 'answer' });
      return 'failed';
    }
    const version = releaseVersionOf(answer);
    if (version === null) {
      this.deps.log({ event: 'update-check-failed', reason: 'answer' });
      return 'failed';
    }
    return version;
  }

  private schedule(ms: number): void {
    this.cancelTimer();
    if (this.stopped || !this.deps.settings.check()) return;
    this.timer = this.setTimer(() => {
      this.timer = null;
      void this.checkNow({ automatic: true });
    }, ms);
  }

  private cancelTimer(): void {
    if (this.timer !== null) this.clearTimer(this.timer);
    this.timer = null;
  }
}
