import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { UPDATE_CHECK_INTERVAL_MS } from '@majarra/shared';
import { createDefaultHandlers, NotImplementedError } from '../src/handlers.js';
import {
  FIRST_CHECK_DELAY_MS,
  UpdateChecker,
  openUpdateSettings,
  releaseVersionOf,
  type UpdateCheckerDeps,
  type UpdateSettingsFile,
} from '../src/updates.js';

const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});
const tempDir = () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'majarra-updates-'));
  dirs.push(dir);
  return dir;
};

const memorySettings = (check = false): UpdateSettingsFile => {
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

const release = (tag: string, extra: Record<string, unknown> = {}) =>
  new Response(JSON.stringify({ tag_name: tag, draft: false, prerelease: false, body: 'notes', assets: [], ...extra }), { status: 200 });

interface Harness {
  checker: UpdateChecker;
  fetch: ReturnType<typeof vi.fn>;
  openExternal: ReturnType<typeof vi.fn>;
  notify: ReturnType<typeof vi.fn>;
  log: ReturnType<typeof vi.fn>;
  timers: { fn: () => void; ms: number }[];
  settings: UpdateSettingsFile;
}

function harness(answer: () => Promise<Response>, opts: { check?: boolean; current?: string; locale?: 'en' | 'ar' } = {}): Harness {
  const fetch = vi.fn(async () => answer());
  const openExternal = vi.fn(async () => undefined);
  const notify = vi.fn();
  const log = vi.fn();
  const timers: { fn: () => void; ms: number }[] = [];
  const settings = memorySettings(opts.check ?? false);
  const deps: UpdateCheckerDeps = {
    settings,
    currentVersion: opts.current ?? '0.1.0',
    fetch,
    openExternal,
    notify,
    locale: () => opts.locale ?? 'en',
    log,
    now: () => 1_000,
    setTimer: (fn, ms) => {
      // A fired timer is gone, as with setTimeout.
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
  };
  return { checker: new UpdateChecker(deps), fetch, openExternal, notify, log, timers, settings };
}

describe('P5-B3 update check: reading GitHub’s answer', () => {
  it('reads only a published, stable vX.Y.Z tag', () => {
    expect(releaseVersionOf({ tag_name: 'v1.2.3', draft: false, prerelease: false })).toBe('1.2.3');
    expect(releaseVersionOf({ tag_name: 'v1.2.3', draft: true, prerelease: false })).toBeNull();
    expect(releaseVersionOf({ tag_name: 'v1.2.3', draft: false, prerelease: true })).toBeNull();
    expect(releaseVersionOf({ tag_name: 'v1.2.3-beta.1', draft: false, prerelease: false })).toBeNull();
    expect(releaseVersionOf({ tag_name: '1.2.3', draft: false, prerelease: false })).toBeNull();
    expect(releaseVersionOf({ tag_name: 'v1.2.3', prerelease: false })).toBeNull();
    expect(releaseVersionOf(null)).toBeNull();
    expect(releaseVersionOf('v1.2.3')).toBeNull();
  });
});

describe('P5-B3 update check: the checker', () => {
  it('is off and asks nothing until turned on', () => {
    const h = harness(async () => release('v0.2.0'));
    h.checker.start();
    expect(h.timers).toHaveLength(0);
    expect(h.checker.status()).toEqual({ check: false, state: 'off', mode: 'notify', current: '0.1.0', latest: null, progress: null, notice: false, checkedAt: null });
    expect(h.fetch).not.toHaveBeenCalled();
  });

  it('asks only GitHub’s API for Majarra’s own latest release, with no redirects', async () => {
    const h = harness(async () => release('v0.1.0'));
    await h.checker.checkNow();
    expect(h.fetch).toHaveBeenCalledTimes(1);
    const [url, init] = h.fetch.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('https://api.github.com/repos/ashayyan/majarra/releases/latest');
    expect(init.method).toBe('GET');
    expect(init.redirect).toBe('error');
    expect(init.body).toBeUndefined();
  });

  it('finds a newer version, and opens only its release page built from the version', async () => {
    const h = harness(async () => release('v0.2.0', { html_url: 'https://evil.example/download' }));
    const status = await h.checker.checkNow();
    expect(status).toEqual({ check: false, state: 'available', mode: 'notify', current: '0.1.0', latest: '0.2.0', progress: null, notice: false, checkedAt: 1_000 });
    await expect(h.checker.openPage()).resolves.toEqual({ opened: true });
    expect(h.openExternal).toHaveBeenCalledWith('https://github.com/ashayyan/majarra/releases/tag/v0.2.0');
    // A check the person pressed shows in Settings; it is not also a notification.
    expect(h.notify).not.toHaveBeenCalled();
    expect(h.log).toHaveBeenCalledWith({ event: 'update-check', outcome: 'available' });
  });

  it('says current when this is the newest, and opens nothing', async () => {
    const h = harness(async () => release('v0.1.0'));
    expect((await h.checker.checkNow()).state).toBe('current');
    await expect(h.checker.openPage()).resolves.toEqual({ opened: false });
    expect(h.openExternal).not.toHaveBeenCalled();
  });

  it('treats a pre-release build as older than its release', async () => {
    const h = harness(async () => release('v0.2.0'), { current: '0.2.0-beta.1' });
    expect((await h.checker.checkNow()).state).toBe('available');
  });

  it('says current when nothing is published yet', async () => {
    const h = harness(async () => new Response('{"message":"Not Found"}', { status: 404 }));
    expect(await h.checker.checkNow()).toMatchObject({ state: 'current', latest: null });
    expect(h.log).toHaveBeenCalledWith({ event: 'update-check', outcome: 'none-published' });
  });

  it('fails softly when GitHub cannot be reached or answers oddly', async () => {
    const down = harness(async () => {
      throw new TypeError('fetch failed');
    });
    expect((await down.checker.checkNow()).state).toBe('failed');
    expect(down.log).toHaveBeenCalledWith({ event: 'update-check-failed', reason: 'network' });

    const busy = harness(async () => new Response('slow down', { status: 403 }));
    expect((await busy.checker.checkNow()).state).toBe('failed');
    expect(busy.log).toHaveBeenCalledWith({ event: 'update-check-failed', reason: 'status' });

    const junk = harness(async () => new Response('<html>', { status: 200 }));
    expect((await junk.checker.checkNow()).state).toBe('failed');
    expect(junk.log).toHaveBeenCalledWith({ event: 'update-check-failed', reason: 'answer' });

    const huge = harness(async () => new Response(`{"tag_name":"v9.9.9","x":"${'a'.repeat(600_000)}"}`, { status: 200 }));
    expect((await huge.checker.checkNow()).state).toBe('failed');

    const odd = harness(async () => release('v9.9.9/../../x'));
    expect((await odd.checker.checkNow()).state).toBe('failed');
    await expect(odd.checker.openPage()).resolves.toEqual({ opened: false });
  });

  it('shares a check already under way', async () => {
    let resolve: (r: Response) => void = () => undefined;
    const h = harness(() => new Promise<Response>((r) => (resolve = r)));
    const a = h.checker.checkNow();
    const b = h.checker.checkNow();
    expect(h.checker.status().state).toBe('checking');
    resolve(release('v0.1.0'));
    await Promise.all([a, b]);
    expect(h.fetch).toHaveBeenCalledTimes(1);
  });

  it('turned on, checks now, then a minute after each start and every 6 hours', async () => {
    const h = harness(async () => release('v0.1.0'));
    await h.checker.setCheck(true);
    expect(h.fetch).toHaveBeenCalledTimes(1);
    expect(h.timers.map((t) => t.ms)).toEqual([UPDATE_CHECK_INTERVAL_MS]);

    const restarted = harness(async () => release('v0.1.0'), { check: true });
    restarted.checker.start();
    expect(restarted.timers.map((t) => t.ms)).toEqual([FIRST_CHECK_DELAY_MS]);
    restarted.timers[0]?.fn();
    await vi.waitFor(() => expect(restarted.timers.map((t) => t.ms)).toEqual([UPDATE_CHECK_INTERVAL_MS]));
  });

  it('turned off, stops the regular check', async () => {
    const h = harness(async () => release('v0.1.0'), { check: true });
    h.checker.start();
    await h.checker.setCheck(false);
    expect(h.timers).toHaveLength(0);
    expect(h.checker.status().check).toBe(false);
  });

  it('tells a newer version once, by one notification from the daily check, in the person’s language', async () => {
    const h = harness(async () => release('v0.2.0'), { check: true, locale: 'ar' });
    h.checker.start();
    h.timers[0]?.fn();
    await vi.waitFor(() => expect(h.notify).toHaveBeenCalledTimes(1));
    expect(h.notify).toHaveBeenCalledWith({ title: 'نسخة جديدة من مجرة متاحة', body: 'النسخة 0.2.0 جاهزة. افتح الإعدادات لتراها وتنزّلها.' });
    expect(h.settings.notified()).toBe('0.2.0');
    h.timers[0]?.fn();
    await vi.waitFor(() => expect(h.fetch).toHaveBeenCalledTimes(2));
    expect(h.notify).toHaveBeenCalledTimes(1);
  });

  it('stops for good on quit', () => {
    const h = harness(async () => release('v0.1.0'), { check: true });
    h.checker.start();
    h.checker.stop();
    expect(h.timers).toHaveLength(0);
    h.checker.start();
    expect(h.timers).toHaveLength(0);
  });
});

describe('P5-B3 update check: saved setting', () => {
  it('is on for a new profile of a release build, off for other builds, and keeps the person’s choice', () => {
    expect(openUpdateSettings(tempDir(), true).check()).toBe(true);
    expect(openUpdateSettings(tempDir(), false).check()).toBe(false);
    const dir = tempDir();
    openUpdateSettings(dir, true).setCheck(false);
    expect(openUpdateSettings(dir, true).check()).toBe(false);
  });

  it('keeps the choice and the version told', () => {
    const dir = tempDir();
    const first = openUpdateSettings(dir, false);
    expect(first.check()).toBe(false);
    expect(first.notified()).toBeNull();
    first.setCheck(true);
    first.setNotified('0.2.0');
    const again = openUpdateSettings(dir, false);
    expect(again.check()).toBe(true);
    expect(again.notified()).toBe('0.2.0');
    expect(JSON.parse(readFileSync(path.join(dir, 'settings.json'), 'utf8')).updates).toEqual({ check: true, notified: '0.2.0' });
  });
});

describe('P5-B3 update check: IPC', () => {
  it('answers NOT_IMPLEMENTED without a checker', async () => {
    const handlers = createDefaultHandlers({ appVersion: '0.0.0' });
    await expect(handlers['updates.status']({})).rejects.toBeInstanceOf(NotImplementedError);
    await expect(handlers['updates.openPage']({})).rejects.toBeInstanceOf(NotImplementedError);
  });

  it('passes the channels to the checker', async () => {
    const h = harness(async () => release('v0.2.0'));
    const handlers = createDefaultHandlers({ appVersion: '0.0.0', updates: h.checker });
    await expect(handlers['updates.status']({})).resolves.toMatchObject({ state: 'off' });
    await expect(handlers['updates.checkNow']({})).resolves.toMatchObject({ state: 'available', latest: '0.2.0' });
    await expect(handlers['updates.openPage']({})).resolves.toEqual({ opened: true });
    await expect(handlers['updates.setCheck']({ check: true })).resolves.toMatchObject({ check: true });
    // Notify mode installs nothing itself: Restart now and Later do nothing.
    await expect(handlers['updates.restart']({})).resolves.toEqual({ restarting: false });
    await expect(handlers['updates.later']({})).resolves.toMatchObject({ mode: 'notify', notice: false });
  });

  it('tells the window each change of state', async () => {
    const changes: string[] = [];
    const h = harness(async () => release('v0.2.0'));
    h.checker.onChange((status) => changes.push(status.state));
    await h.checker.checkNow();
    expect(changes).toEqual(['checking', 'available']);
  });
});
