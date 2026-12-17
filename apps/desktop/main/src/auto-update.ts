import { UPDATE_CHECK_INTERVAL_MS, type Locale, type UpdateMode, type UpdateState, type UpdateStatus } from '@majarra/shared';
import type { JobAlert } from './job-alerts.js';
import { FIRST_CHECK_DELAY_MS, type UpdateLogEvent, type UpdateSettingsFile, type Updates, type UpdateTimers } from './updates.js';

/**
 * P5-B3, automatic updates (2026-12-17; the owner: "I don't want to install the app by hand every
 * time"). The Windows installer build updates itself with electron-updater from Majarra's own
 * GitHub releases: a minute after start and every 6 hours it checks, downloads a newer version in
 * the background, and once it is downloaded and its sha512 matches the release's latest.yml, says
 * "Update ready, restart to finish" with Restart now and Later. Later installs it when Majarra quits.
 *
 * The builds are not code-signed yet, so there is no publisher to check: electron-updater's sha512
 * check of latest.yml, fetched over https from the release, is what ties the download to the
 * release. A beta build (0.1.0-beta.1) follows newer betas and releases; a release build follows
 * releases only. Turned off in Settings, nothing is checked and nothing installs on quit.
 *
 * electron-updater sits behind AutoUpdaterLike so this logic is tested with a fake.
 */

export type AutoUpdaterEvent =
  | 'checking-for-update'
  | 'update-available'
  | 'update-not-available'
  | 'download-progress'
  | 'update-downloaded'
  | 'error';

export interface AutoUpdaterOptions {
  autoDownload: boolean;
  autoInstallOnAppQuit: boolean;
  allowPrerelease: boolean;
  allowDowngrade: boolean;
}

export interface AutoUpdaterLike {
  configure(options: AutoUpdaterOptions): void;
  /** One check; with autoDownload on, a newer version starts downloading in the background. */
  check(): Promise<void>;
  /** Quits Majarra, runs the downloaded installer silently, then starts Majarra again. */
  quitAndInstall(): void;
  on(event: AutoUpdaterEvent, listener: (info: unknown) => void): void;
}

/**
 * Which mode this build runs in. Only an installed Windows release build replaces itself: an
 * unreleased build from main is 0.0.0 (CI installs one and must not update it), a dev run is not
 * installed, macOS needs a signed app, and no Linux download ships with a release yet.
 */
export function autoUpdateMode({ platform, packaged, version }: { platform: NodeJS.Platform; packaged: boolean; version: string }): UpdateMode {
  return platform === 'win32' && packaged && version !== '0.0.0' ? 'auto' : 'notify';
}

/** Whether updates are on by default here: for a release build, which 0.0.0 and dev runs are not. */
export function updatesOnByDefault({ packaged, version }: { packaged: boolean; version: string }): boolean {
  return packaged && version !== '0.0.0';
}

const VERSION = /^\d{1,6}\.\d{1,6}\.\d{1,6}(-[0-9A-Za-z.-]{1,40})?$/;

function versionOf(info: unknown): string | null {
  if (typeof info !== 'object' || info === null) return null;
  const version = (info as Record<string, unknown>).version;
  return typeof version === 'string' && VERSION.test(version) ? version : null;
}

function percentOf(info: unknown): number | null {
  if (typeof info !== 'object' || info === null) return null;
  const percent = (info as Record<string, unknown>).percent;
  return typeof percent === 'number' && Number.isFinite(percent) ? Math.max(0, Math.min(100, Math.floor(percent))) : null;
}

const WORDS: Readonly<Record<Locale, { title: string; body: (v: string) => string }>> = {
  en: {
    title: 'Majarra update ready',
    body: (v) => `Version ${v} is downloaded. Restart Majarra to finish; your chats and bots stay as they are.`,
  },
  ar: {
    title: 'تحديث مجرة جاهز',
    body: (v) => `نُزّلت النسخة ${v}. أعد تشغيل مجرة لإكمال التحديث، وتبقى محادثاتك وبوتاتك كما هي.`,
  },
};

export interface AutoUpdateDeps extends UpdateTimers {
  updater: AutoUpdaterLike;
  settings: UpdateSettingsFile;
  /** This build's version (app.getVersion()). */
  currentVersion: string;
  /** One desktop notification; the caller applies quiet hours. A click brings Majarra forward. */
  notify: (alert: JobAlert) => void;
  locale: () => Locale;
  log: (event: UpdateLogEvent) => void;
  /** Runs right before quit-and-install, so keep working in the background lets the window close. */
  beforeRestart: () => void;
}

export class AutoUpdateService implements Updates {
  private state: UpdateState;
  private latest: string | null = null;
  private progress: number | null = null;
  /** The person said Later to the update that is ready; its notice stays hidden. */
  private laterSaid = false;
  private readyVersion: string | null = null;
  private checkedAt: number | null = null;
  private inFlight: Promise<UpdateStatus> | null = null;
  private timer: unknown = null;
  private stopped = false;
  private listener: ((status: UpdateStatus) => void) | null = null;
  private readonly now: () => number;
  private readonly setTimer: (fn: () => void, ms: number) => unknown;
  private readonly clearTimer: (handle: unknown) => void;

  constructor(private readonly deps: AutoUpdateDeps) {
    this.state = deps.settings.check() ? 'current' : 'off';
    this.now = deps.now ?? Date.now;
    this.setTimer = deps.setTimer ?? ((fn, ms) => setTimeout(fn, ms));
    this.clearTimer = deps.clearTimer ?? ((handle) => clearTimeout(handle as ReturnType<typeof setTimeout>));
    this.configure();
    const u = deps.updater;
    u.on('update-available', (info) => {
      this.latest = versionOf(info);
      this.state = 'downloading';
      this.progress = 0;
      this.deps.log({ event: 'update-check', outcome: 'downloading' });
      this.changed();
    });
    u.on('download-progress', (info) => {
      const percent = percentOf(info);
      if (this.state !== 'downloading' || percent === null || percent === this.progress) return;
      this.progress = percent;
      this.changed();
    });
    u.on('update-downloaded', (info) => this.downloaded(versionOf(info)));
    u.on('error', () => {
      // A check's own failure is told by check() itself; this is a download that broke.
      if (this.state !== 'downloading') return;
      this.state = 'failed';
      this.progress = null;
      this.deps.log({ event: 'update-check-failed', reason: 'download' });
      this.changed();
    });
  }

  status(): UpdateStatus {
    const check = this.deps.settings.check();
    return {
      check,
      state: this.state,
      mode: 'auto',
      current: this.deps.currentVersion,
      latest: this.latest,
      progress: this.state === 'downloading' ? this.progress : null,
      notice: this.state === 'ready' && check && !this.laterSaid,
      checkedAt: this.checkedAt,
    };
  }

  onChange(listener: (status: UpdateStatus) => void): void {
    this.listener = listener;
  }

  start(): void {
    this.schedule(FIRST_CHECK_DELAY_MS);
  }

  stop(): void {
    this.stopped = true;
    this.cancelTimer();
  }

  async setCheck(on: boolean): Promise<UpdateStatus> {
    this.deps.settings.setCheck(on);
    this.configure();
    if (!on) {
      this.cancelTimer();
      if (this.state === 'current' || this.state === 'failed') this.state = 'off';
      this.changed();
      return this.status();
    }
    if (this.state === 'off') this.state = 'current';
    return this.checkNow();
  }

  /**
   * One check now, on a timer or the person's press (both behave the same here: the ready
   * notification is told once per version either way). Shared with one under way; none while a
   * version downloads or waits to install.
   */
  checkNow(): Promise<UpdateStatus> {
    if (this.state === 'downloading' || this.state === 'ready') return Promise.resolve(this.status());
    if (this.inFlight) return this.inFlight;
    this.state = 'checking';
    this.changed();
    const run = this.runCheck().finally(() => {
      this.inFlight = null;
      if (this.deps.settings.check()) this.schedule(UPDATE_CHECK_INTERVAL_MS);
    });
    this.inFlight = run;
    return run;
  }

  /** Auto mode opens no page; the release page belongs to notify mode. */
  openPage(): Promise<{ opened: boolean }> {
    return Promise.resolve({ opened: false });
  }

  restart(): { restarting: boolean } {
    if (this.state !== 'ready') return { restarting: false };
    this.deps.beforeRestart();
    this.deps.updater.quitAndInstall();
    return { restarting: true };
  }

  later(): UpdateStatus {
    if (this.state === 'ready' && !this.laterSaid) {
      this.laterSaid = true;
      this.changed();
    }
    return this.status();
  }

  private async runCheck(): Promise<UpdateStatus> {
    try {
      await this.deps.updater.check();
    } catch {
      this.checkedAt = this.now();
      if (this.state === 'checking') {
        this.state = 'failed';
        this.deps.log({ event: 'update-check-failed', reason: 'network' });
        this.changed();
      }
      return this.status();
    }
    this.checkedAt = this.now();
    // A newer version moved the state on through the updater's events; otherwise this is the newest.
    if (this.state === 'checking') {
      this.state = 'current';
      this.deps.log({ event: 'update-check', outcome: 'current' });
      this.changed();
    }
    return this.status();
  }

  private downloaded(version: string | null): void {
    const first = this.state !== 'ready' || this.readyVersion !== version;
    this.state = 'ready';
    this.progress = null;
    if (version !== null) this.latest = version;
    this.readyVersion = version;
    if (!first) return;
    this.laterSaid = false;
    this.deps.log({ event: 'update-check', outcome: 'ready' });
    // Told once per version, even when electron-updater says downloaded again after a restart.
    if (version !== null && this.deps.settings.check() && this.deps.settings.notified() !== version) {
      this.deps.settings.setNotified(version);
      const words = WORDS[this.deps.locale()];
      this.deps.notify({ title: words.title, body: words.body(version) });
    }
    this.changed();
  }

  private configure(): void {
    this.deps.updater.configure({
      autoDownload: true,
      autoInstallOnAppQuit: this.deps.settings.check(),
      allowPrerelease: this.deps.currentVersion.includes('-'),
      allowDowngrade: false,
    });
  }

  private changed(): void {
    this.listener?.(this.status());
  }

  private schedule(ms: number): void {
    this.cancelTimer();
    if (this.stopped || !this.deps.settings.check()) return;
    this.timer = this.setTimer(() => {
      this.timer = null;
      void this.checkNow();
    }, ms);
  }

  private cancelTimer(): void {
    if (this.timer !== null) this.clearTimer(this.timer);
    this.timer = null;
  }
}
