import { readFile, readdir } from 'node:fs/promises';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createPdfPrinter, lockPrintSession, PRINT_OPTIONS, PRINT_PARTITION, type PrintSession, type PrintWindow } from '../src/pdf-printer.js';

type Listener = (details: { url: string }, callback: (response: { cancel: boolean }) => void) => void;

interface FakeSession {
  blocker: Listener | null;
  permission: ((wc: unknown, p: string, cb: (granted: boolean) => void) => void) | null;
  check: (() => boolean) | null;
  setPermissionRequestHandler(h: (wc: unknown, p: string, cb: (granted: boolean) => void) => void): void;
  setPermissionCheckHandler(h: () => boolean): void;
  webRequest: { onBeforeRequest(filter: { urls: string[] }, listener: Listener): void };
}

function fakeSession(): FakeSession {
  const s: FakeSession = {
    blocker: null,
    permission: null,
    check: null,
    setPermissionRequestHandler(h) {
      s.permission = h;
    },
    setPermissionCheckHandler(h: () => boolean) {
      s.check = h;
    },
    webRequest: {
      onBeforeRequest(_filter: { urls: string[] }, listener: Listener) {
        s.blocker = listener;
      },
    },
  };
  return s;
}

const cancelled = (s: FakeSession, url: string): boolean => {
  let out = false;
  s.blocker?.({ url }, (r) => (out = r.cancel));
  return out;
};

function fakeWindow(behaviour: { hang?: boolean; fail?: boolean }, seen: { options?: Record<string, unknown>; html?: string; url?: string; destroyed: number; denied?: boolean; prevented: number }, s: FakeSession) {
  return (options: Record<string, unknown>): PrintWindow => {
    seen.options = options;
    let destroyed = false;
    return {
      async loadURL(url) {
        seen.url = url;
        // The page itself may load; anything it points at may not.
        expect(cancelled(s, url)).toBe(false);
        expect(cancelled(s, 'https://example.com/x.png')).toBe(true);
        // A picture written into the page itself, and nothing else of that kind.
        expect(cancelled(s, 'data:image/png;base64,AAAA')).toBe(false);
        expect(cancelled(s, 'data:text/html,x')).toBe(true);
        seen.html = await readFile(new URL(url), 'utf8');
      },
      isDestroyed: () => destroyed,
      destroy() {
        destroyed = true;
        seen.destroyed += 1;
      },
      webContents: {
        printToPDF(opts) {
          expect(opts).toEqual({ ...PRINT_OPTIONS });
          if (behaviour.fail) return Promise.reject(new Error('print failed'));
          if (behaviour.hang) return new Promise<Uint8Array>(() => undefined);
          return Promise.resolve(new TextEncoder().encode('%PDF-1.4 fake'));
        },
        setWindowOpenHandler(h) {
          seen.denied = h().action === 'deny';
        },
        on(_event, listener) {
          const e = { prevented: false, preventDefault: () => (seen.prevented += 1) };
          listener(e);
        },
      },
    };
  };
}

describe('PDF printing in a locked-down hidden window', () => {
  let temp: string;
  beforeEach(async () => {
    temp = await mkdtemp(path.join(tmpdir(), 'majarra-printer-test-'));
  });
  afterEach(async () => {
    await rm(temp, { recursive: true, force: true });
  });

  it('prints the page with JavaScript off in its own session, then removes the window and the page', async () => {
    const s = fakeSession();
    const seen = { destroyed: 0, prevented: 0 } as { options?: Record<string, unknown>; html?: string; url?: string; destroyed: number; denied?: boolean; prevented: number };
    const print = createPdfPrinter({ session: s as unknown as PrintSession, newWindow: fakeWindow({}, seen, s), tempDir: temp });
    const bytes = await print('<!doctype html><p>Grüße</p>');
    expect(new TextDecoder().decode(bytes)).toBe('%PDF-1.4 fake');
    expect(seen.html).toBe('<!doctype html><p>Grüße</p>');
    expect(seen.url?.startsWith('file:')).toBe(true);
    expect(seen.options).toMatchObject({
      show: false,
      webPreferences: { session: s, javascript: false, sandbox: true, contextIsolation: true, nodeIntegration: false, images: true },
    });
    expect(seen.denied).toBe(true);
    expect(seen.prevented).toBe(2);
    expect(seen.destroyed).toBe(1);
    expect(await readdir(temp)).toEqual([]);
    // Once printed, not even the page itself may load.
    expect(cancelled(s, seen.url ?? '')).toBe(true);
  });

  it('allows no permission in the print session', () => {
    const s = fakeSession();
    lockPrintSession(s as unknown as PrintSession, () => null);
    let granted: boolean | null = null;
    s.permission?.(null, 'media', (g) => (granted = g));
    expect(granted).toBe(false);
    expect(s.check?.()).toBe(false);
    expect(cancelled(s, 'file:///etc/passwd')).toBe(true);
    expect(PRINT_PARTITION.startsWith('persist:')).toBe(false);
  });

  it('gives up on a print that hangs, and cleans up after a failed one', async () => {
    const s = fakeSession();
    const seen = { destroyed: 0, prevented: 0 };
    const hang = createPdfPrinter({ session: s as unknown as PrintSession, newWindow: fakeWindow({ hang: true }, seen, s), tempDir: temp, timeoutMs: 50 });
    await expect(hang('<p>x</p>')).rejects.toThrow('too long');
    const fail = createPdfPrinter({ session: s as unknown as PrintSession, newWindow: fakeWindow({ fail: true }, seen, s), tempDir: temp });
    await expect(fail('<p>x</p>')).rejects.toThrow('print failed');
    expect(seen.destroyed).toBe(2);
    expect(await readdir(temp)).toEqual([]);
  });

  it('prints one document at a time', async () => {
    const s = fakeSession();
    let open = 0;
    let most = 0;
    const print = createPdfPrinter({
      session: s as unknown as PrintSession,
      tempDir: temp,
      newWindow: () => {
        open += 1;
        most = Math.max(most, open);
        let gone = false;
        return {
          loadURL: () => new Promise((r) => setTimeout(r, 10)),
          isDestroyed: () => gone,
          destroy: () => {
            gone = true;
            open -= 1;
          },
          webContents: { printToPDF: () => Promise.resolve(new Uint8Array([1])), setWindowOpenHandler: () => undefined, on: () => undefined },
        };
      },
    });
    await Promise.all([print('a'), print('b'), print('c')]);
    expect(most).toBe(1);
  });

  it('skips a print stopped while it waited, and ends one stopped while printing', async () => {
    const s = fakeSession();
    const seen = { destroyed: 0, prevented: 0 };
    let windows = 0;
    const hanging = fakeWindow({ hang: true }, seen, s);
    const print = createPdfPrinter({
      session: s as unknown as PrintSession,
      tempDir: temp,
      newWindow: (options) => {
        windows += 1;
        return hanging(options as unknown as Record<string, unknown>);
      },
    });
    const first = new AbortController();
    const waiting = new AbortController();
    const running = print('<p>first</p>', first.signal);
    const queued = print('<p>second</p>', waiting.signal);
    waiting.abort();
    // Stop the first only once its window is open, however slow the disk is.
    await vi.waitFor(() => expect(windows).toBe(1));
    first.abort();
    await expect(running).rejects.toThrow('stopped');
    await expect(queued).rejects.toThrow('stopped');
    // Only the first ever opened a window, and it is gone.
    expect(windows).toBe(1);
    expect(seen.destroyed).toBe(1);
    expect(await readdir(temp)).toEqual([]);
  });

  it('hears a stop that comes while the page is being staged, and never opens a window for it', async () => {
    const s = fakeSession();
    const seen = { destroyed: 0, prevented: 0 };
    let windows = 0;
    const hanging = fakeWindow({ hang: true }, seen, s);
    const print = createPdfPrinter({
      session: s as unknown as PrintSession,
      tempDir: temp,
      timeoutMs: 60_000,
      newWindow: (options) => {
        windows += 1;
        return hanging(options as unknown as Record<string, unknown>);
      },
    });
    const stop = new AbortController();
    const printing = print('<p>staged</p>', stop.signal);
    // The print has started and is waiting on the file system to stage its page.
    await Promise.resolve();
    await Promise.resolve();
    stop.abort();
    await expect(printing).rejects.toThrow('stopped');
    expect(windows).toBe(0);
    expect(await readdir(temp)).toEqual([]);
  });
});
