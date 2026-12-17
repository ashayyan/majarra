import { describe, expect, it, vi } from 'vitest';
import { UPDATE_CHECK_INTERVAL_MS, type UpdateStatus } from '@majarra/shared';
import { createDefaultHandlers } from '../src/handlers.js';
import {
  AutoUpdateService,
  autoUpdateMode,
  type AutoUpdaterEvent,
  type AutoUpdaterLike,
  type AutoUpdaterOptions,
} from '../src/auto-update.js';
import { createUpdatesChangedSender, type PushTarget } from '../src/run-events.js';
import { FIRST_CHECK_DELAY_MS, type UpdateSettingsFile } from '../src/updates.js';

/**
 * P5-B3, automatic updates (2026-12-17): the wrapper around electron-updater, driven here by a fake
 * updater that emits the same events in the same order as electron-updater does.
 */

class FakeUpdater implements AutoUpdaterLike {
  options: AutoUpdaterOptions | null = null;
  checks = 0;
  installs: number[] = [];
  /** What the next check does: emit these events in order, or fail. */
  next: Array<[AutoUpdaterEvent, unknown?]> | 'fail' = [['update-not-available', { version: '0.1.0' }]];
  private listeners = new Map<AutoUpdaterEvent, Array<(info: unknown) => void>>();

  configure(options: AutoUpdaterOptions): void {
    this.options = { ...options };
  }

  on(event: AutoUpdaterEvent, listener: (info: unknown) => void): void {
    this.listeners.set(event, [...(this.listeners.get(event) ?? []), listener]);
  }

  emit(event: AutoUpdaterEvent, info?: unknown): void {
    for (const listener of this.listeners.get(event) ?? []) listener(info);
  }

  async check(): Promise<void> {
    this.checks += 1;
    this.emit('checking-for-update');
    const next = this.next;
    if (next === 'fail') {
      // electron-updater emits error and rejects the check.
      this.emit('error', new Error('net::ERR_INTERNET_DISCONNECTED https://github.com/...'));
      throw new Error('net::ERR_INTERNET_DISCONNECTED');
    }
    for (const [event, info] of next) this.emit(event, info);
  }

  /** Shared with the harness's beforeRestart, to check what ran first. */
  order: string[] = [];

  quitAndInstall(): void {
    this.installs.push(this.checks);
    this.order.push('install');
  }
}

const memorySettings = (check: boolean): UpdateSettingsFile => {
  let on = check;
  let told: string | null = null;
  return {
    check: () => on,
    setCheck: (value) => {
      on = value;
    },
    notified: () => told,
    setNotified: (version) => {
      told = version;
    },
  };
};

const DOWNLOAD: Array<[AutoUpdaterEvent, unknown?]> = [
  ['update-available', { version: '0.2.0' }],
  ['download-progress', { percent: 12.7 }],
  ['download-progress', { percent: 64.2 }],
  ['update-downloaded', { version: '0.2.0' }],
];

function harness(opts: { check?: boolean; current?: string; locale?: 'en' | 'ar' } = {}) {
  const updater = new FakeUpdater();
  const notify = vi.fn();
  const log = vi.fn();
  const beforeRestart = vi.fn(() => {
    updater.order.push('before');
  });
  const timers: { fn: () => void; ms: number }[] = [];
  const settings = memorySettings(opts.check ?? true);
  const changes: UpdateStatus[] = [];
  const service = new AutoUpdateService({
    updater,
    settings,
    currentVersion: opts.current ?? '0.1.0',
    notify,
    locale: () => opts.locale ?? 'en',
    log,
    beforeRestart,
    now: () => 5_000,
    setTimer: (fn, ms) => {
      const t = {
        fn: () => {
          const i = timers.indexOf(t);
          if (i >= 0) timers.splice(i, 1);
          fn();
        },
        ms,
      };
      timers.push(t);
      return t;
    },
    clearTimer: (handle) => {
      const i = timers.indexOf(handle as { fn: () => void; ms: number });
      if (i >= 0) timers.splice(i, 1);
    },
  });
  service.onChange((status) => changes.push(status));
  return { service, updater, notify, log, beforeRestart, timers, settings, changes };
}

describe('autoUpdateMode', () => {
  it('updates itself only in an installed Windows release build', () => {
    expect(autoUpdateMode({ platform: 'win32', packaged: true, version: '0.1.0' })).toBe('auto');
    expect(autoUpdateMode({ platform: 'win32', packaged: true, version: '0.1.0-beta.1' })).toBe('auto');
    // An unreleased build from main (CI's installer, 0.0.0) never replaces itself.
    expect(autoUpdateMode({ platform: 'win32', packaged: true, version: '0.0.0' })).toBe('notify');
    expect(autoUpdateMode({ platform: 'win32', packaged: false, version: '0.1.0' })).toBe('notify');
    // macOS needs a signed app to update itself; Linux has no release download yet.
    expect(autoUpdateMode({ platform: 'darwin', packaged: true, version: '0.1.0' })).toBe('notify');
    expect(autoUpdateMode({ platform: 'linux', packaged: true, version: '0.1.0' })).toBe('notify');
  });
});

describe('AutoUpdateService (electron-updater)', () => {
  it('sets the updater up: downloads by itself, installs on quit while on, betas only for a beta build', () => {
    const stable = harness();
    expect(stable.updater.options).toEqual({ autoDownload: true, autoInstallOnAppQuit: true, allowPrerelease: false, allowDowngrade: false });
    const beta = harness({ current: '0.1.0-beta.1' });
    expect(beta.updater.options).toMatchObject({ allowPrerelease: true, allowDowngrade: false });
    const off = harness({ check: false });
    expect(off.updater.options).toMatchObject({ autoInstallOnAppQuit: false });
    expect(off.service.status()).toMatchObject({ check: false, state: 'off', mode: 'auto' });
  });

  it('checks a minute after start and then every 6 hours', async () => {
    const h = harness();
    h.service.start();
    expect(h.timers.map((t) => t.ms)).toEqual([FIRST_CHECK_DELAY_MS]);
    expect(h.updater.checks).toBe(0);
    h.timers[0]?.fn();
    await vi.waitFor(() => expect(h.timers.map((t) => t.ms)).toEqual([UPDATE_CHECK_INTERVAL_MS]));
    expect(h.updater.checks).toBe(1);
    expect(h.service.status()).toMatchObject({ state: 'current', checkedAt: 5_000 });
    expect(h.log).toHaveBeenCalledWith({ event: 'update-check', outcome: 'current' });
  });

  it('downloads a newer version in the background, then says it is ready', async () => {
    const h = harness();
    h.updater.next = DOWNLOAD;
    const status = await h.service.checkNow();
    expect(status).toEqual({
      check: true,
      state: 'ready',
      mode: 'auto',
      current: '0.1.0',
      latest: '0.2.0',
      progress: null,
      notice: true,
      checkedAt: 5_000,
    });
    expect(h.changes.map((c) => [c.state, c.progress])).toEqual([
      ['checking', null],
      ['downloading', 0],
      ['downloading', 12],
      ['downloading', 64],
      ['ready', null],
    ]);
    expect(h.notify).toHaveBeenCalledTimes(1);
    expect(h.notify).toHaveBeenCalledWith({
      title: 'Majarra update ready',
      body: 'Version 0.2.0 is downloaded. Restart Majarra to finish; your chats and bots stay as they are.',
    });
    expect(h.log).toHaveBeenCalledWith({ event: 'update-check', outcome: 'ready' });
  });

  it('tells a ready version once, in the person’s language', async () => {
    const h = harness({ locale: 'ar' });
    h.updater.next = DOWNLOAD;
    await h.service.checkNow();
    expect(h.notify).toHaveBeenCalledWith({
      title: 'تحديث مجرة جاهز',
      body: 'نُزّلت النسخة 0.2.0. أعد تشغيل مجرة لإكمال التحديث، وتبقى محادثاتك وبوتاتك كما هي.',
    });
    // electron-updater says downloaded again after the next start (the file is cached): no second note.
    h.updater.emit('update-downloaded', { version: '0.2.0' });
    expect(h.notify).toHaveBeenCalledTimes(1);
  });

  it('does not check again while a version is downloading or waiting', async () => {
    const h = harness();
    h.updater.next = [['update-available', { version: '0.2.0' }]];
    await h.service.checkNow();
    expect(h.service.status().state).toBe('downloading');
    await h.service.checkNow();
    expect(h.updater.checks).toBe(1);
  });

  it('Restart now quits and installs, and only when an update is ready', async () => {
    const h = harness();
    expect(h.service.restart()).toEqual({ restarting: false });
    expect(h.updater.installs).toHaveLength(0);
    h.updater.next = DOWNLOAD;
    await h.service.checkNow();
    expect(h.service.restart()).toEqual({ restarting: true });
    // Keep working in the background must let the window close for good first.
    expect(h.beforeRestart).toHaveBeenCalledTimes(1);
    expect(h.updater.installs).toHaveLength(1);
    expect(h.updater.order).toEqual(['before', 'install']);
  });

  it('Later hides the notice and leaves the install for when Majarra quits', async () => {
    const h = harness();
    h.updater.next = DOWNLOAD;
    await h.service.checkNow();
    const after = h.service.later();
    expect(after).toMatchObject({ state: 'ready', notice: false, latest: '0.2.0' });
    expect(h.changes.at(-1)).toMatchObject({ notice: false });
    expect(h.updater.options?.autoInstallOnAppQuit).toBe(true);
    expect(h.updater.installs).toHaveLength(0);
    // The same version said downloaded again keeps the notice hidden.
    h.updater.emit('update-downloaded', { version: '0.2.0' });
    expect(h.service.status().notice).toBe(false);
  });

  it('turned off: no more checks and nothing installs on quit; on again checks now', async () => {
    const h = harness();
    h.service.start();
    let status = await h.service.setCheck(false);
    expect(status).toMatchObject({ check: false, state: 'off' });
    expect(h.timers).toHaveLength(0);
    expect(h.updater.options?.autoInstallOnAppQuit).toBe(false);
    expect(h.updater.checks).toBe(0);
    status = await h.service.setCheck(true);
    expect(h.updater.checks).toBe(1);
    expect(h.updater.options?.autoInstallOnAppQuit).toBe(true);
    expect(status).toMatchObject({ check: true, state: 'current' });
    expect(h.timers.map((t) => t.ms)).toEqual([UPDATE_CHECK_INTERVAL_MS]);
  });

  it('turned off with an update waiting: the notice goes, Restart now still works', async () => {
    const h = harness();
    h.updater.next = DOWNLOAD;
    await h.service.checkNow();
    const status = await h.service.setCheck(false);
    expect(status).toMatchObject({ state: 'ready', notice: false });
    expect(h.updater.options?.autoInstallOnAppQuit).toBe(false);
    expect(h.service.restart()).toEqual({ restarting: true });
  });

  it('fails softly, logs only a reason, and tries again at the next check', async () => {
    const h = harness();
    h.updater.next = 'fail';
    const status = await h.service.checkNow();
    expect(status).toMatchObject({ state: 'failed', checkedAt: 5_000 });
    expect(h.log).toHaveBeenCalledWith({ event: 'update-check-failed', reason: 'network' });
    for (const call of h.log.mock.calls) expect(JSON.stringify(call)).not.toContain('github.com');
    expect(h.timers.map((t) => t.ms)).toEqual([UPDATE_CHECK_INTERVAL_MS]);
  });

  it('a download that breaks says failed', async () => {
    const h = harness();
    h.updater.next = [['update-available', { version: '0.2.0' }]];
    await h.service.checkNow();
    h.updater.emit('error', new Error('sha512 checksum mismatch'));
    expect(h.service.status()).toMatchObject({ state: 'failed', progress: null });
    expect(h.log).toHaveBeenCalledWith({ event: 'update-check-failed', reason: 'download' });
  });

  it('ignores a version it cannot read', async () => {
    const h = harness();
    h.updater.next = [['update-available', { version: '../../evil' }]];
    await h.service.checkNow();
    expect(h.service.status()).toMatchObject({ state: 'downloading', latest: null });
    h.updater.emit('update-downloaded', { version: 42 });
    expect(h.service.status()).toMatchObject({ state: 'ready', latest: null, notice: true });
    expect(h.notify).not.toHaveBeenCalled();
  });

  it('opens no page: the release page is notify mode’s', async () => {
    const h = harness();
    await expect(h.service.openPage()).resolves.toEqual({ opened: false });
  });

  it('stops for good on quit', () => {
    const h = harness();
    h.service.start();
    h.service.stop();
    expect(h.timers).toHaveLength(0);
    h.service.start();
    expect(h.timers).toHaveLength(0);
  });

  it('answers every updates channel over IPC', async () => {
    const h = harness();
    h.updater.next = DOWNLOAD;
    const handlers = createDefaultHandlers({ appVersion: '0.1.0', updates: h.service });
    await expect(handlers['updates.checkNow']({})).resolves.toMatchObject({ state: 'ready', notice: true });
    await expect(handlers['updates.later']({})).resolves.toMatchObject({ notice: false });
    await expect(handlers['updates.restart']({})).resolves.toEqual({ restarting: true });
  });

  it('pushes each change to the windows, checked against the schema', async () => {
    const h = harness();
    const sent: Array<[string, unknown]> = [];
    const target: PushTarget = { isDestroyed: () => false, send: (channel, payload) => sent.push([channel, payload]) };
    const drops: unknown[] = [];
    const push = createUpdatesChangedSender(() => [target], { onDrop: (issues) => drops.push(issues) });
    h.service.onChange(push);
    h.updater.next = DOWNLOAD;
    await h.service.checkNow();
    expect(sent.map(([channel]) => channel)).toEqual(Array(5).fill('updates.changed'));
    expect(sent.at(-1)?.[1]).toMatchObject({ state: 'ready', notice: true });
    push({ ...h.service.status(), progress: 400 });
    expect(drops).toHaveLength(1);
    expect(sent).toHaveLength(5);
  });
});
