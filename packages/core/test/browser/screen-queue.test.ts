import { describe, expect, it } from 'vitest';
import { ScreenQueue } from '../../src/browser/screen-queue.js';
import { BROWSER_TOOL_PREFIX, BrowserTools } from '../../src/browser/browser-tools.js';
import type { BotBrowser } from '../../src/browser/bot-browser.js';

/** Timers the test moves by hand. */
function clock() {
  let now = 0;
  let id = 0;
  const timers = new Map<number, { at: number; fn: () => void }>();
  return {
    setTimeout: (fn: () => void, ms: number) => {
      id += 1;
      timers.set(id, { at: now + ms, fn });
      return id;
    },
    clearTimeout: (handle: unknown) => {
      timers.delete(handle as number);
    },
    advance(ms: number) {
      now += ms;
      for (const [key, t] of [...timers].sort((a, b) => a[1].at - b[1].at)) {
        if (t.at <= now && timers.has(key)) {
          timers.delete(key);
          t.fn();
        }
      }
    },
  };
}

const flush = () => new Promise<void>((r) => setTimeout(r, 0));

describe('P12-C2 one task per screen at a time', () => {
  it('a second chat on a busy screen queues until the first has been idle', async () => {
    const c = clock();
    const screen = new ScreenQueue({ idleMs: 1000, waitMs: 5000, setTimeout: c.setTimeout, clearTimeout: c.clearTimeout });
    const order: string[] = [];
    expect(await screen.run('a', () => Promise.resolve(order.push('a1')))).toMatchObject({ ok: true });
    expect(screen.holder()).toBe('a');
    const b = screen.run('b', () => Promise.resolve(order.push('b1')));
    await flush();
    expect(screen.waiting()).toBe(1);
    // The holder carries on while b waits.
    await screen.run('a', () => Promise.resolve(order.push('a2')));
    expect(order).toEqual(['a1', 'a2']);
    c.advance(999);
    await flush();
    expect(order).toEqual(['a1', 'a2']);
    c.advance(1);
    expect(await b).toMatchObject({ ok: true });
    expect(order).toEqual(['a1', 'a2', 'b1']);
    expect(screen.holder()).toBe('b');
  });

  it('never frees the screen while a step runs, and serves the line first come first served', async () => {
    const c = clock();
    const screen = new ScreenQueue({ idleMs: 10, waitMs: 5000, setTimeout: c.setTimeout, clearTimeout: c.clearTimeout });
    let finish = (): void => undefined;
    const long = screen.run('a', () => new Promise<void>((r) => (finish = r)));
    await flush();
    const got: string[] = [];
    const b = screen.run('b', () => Promise.resolve(got.push('b')));
    const d = screen.run('d', () => Promise.resolve(got.push('d')));
    c.advance(100);
    await flush();
    expect(got).toEqual([]);
    finish();
    await long;
    c.advance(10);
    await b;
    c.advance(10);
    await d;
    expect(got).toEqual(['b', 'd']);
  });

  it('a wait that runs out says how many are ahead and does nothing', async () => {
    const c = clock();
    const screen = new ScreenQueue({ idleMs: 10_000, waitMs: 50, setTimeout: c.setTimeout, clearTimeout: c.clearTimeout });
    await screen.run('a', () => Promise.resolve());
    let ran = false;
    const b = screen.run('b', () => Promise.resolve());
    const d = screen.run('d', () => Promise.resolve((ran = true)));
    await flush();
    c.advance(50);
    expect(await b).toEqual({ ok: false, ahead: 0 });
    expect(await d).toEqual({ ok: false, ahead: 0 });
    expect(ran).toBe(false);
    expect(screen.waiting()).toBe(0);
  });

  it('release hands the screen on at once; a cancelled wait leaves the line', async () => {
    const c = clock();
    const screen = new ScreenQueue({ idleMs: 10_000, waitMs: 10_000, setTimeout: c.setTimeout, clearTimeout: c.clearTimeout });
    await screen.run('a', () => Promise.resolve());
    const stop = new AbortController();
    const b = screen.run('b', () => Promise.resolve(), stop.signal);
    const d = screen.run('d', () => Promise.resolve('d'));
    await flush();
    stop.abort();
    expect(await b).toMatchObject({ ok: false });
    screen.release('b');
    expect(screen.holder()).toBe('a');
    screen.release('a');
    expect(await d).toEqual({ ok: true, value: 'd' });
  });
});

describe('P12-C2 the browser tools take turns by chat', () => {
  const fakeBrowser = () =>
    ({
      url: 'https://example.com/',
      title: '',
      control: 'bot',
      step: null,
      read: () => Promise.resolve('hello'),
      takeHandBackNote: () => null,
    }) as unknown as BotBrowser;

  it("tells the second chat's bot the browser is busy, and runs nothing", async () => {
    const c = clock();
    const screen = new ScreenQueue({ idleMs: 10_000, waitMs: 20, setTimeout: c.setTimeout, clearTimeout: c.clearTimeout });
    const tools = new BrowserTools({ browser: fakeBrowser, screen });
    const first = await tools.call(`${BROWSER_TOOL_PREFIX}read`, {}, undefined, { threadId: 't1' });
    expect(first.isError).toBeFalsy();
    const second = tools.call(`${BROWSER_TOOL_PREFIX}where`, {}, undefined, { threadId: 't2' });
    await flush();
    c.advance(20);
    const answer = await second;
    expect(answer.isError).toBe(true);
    expect(answer.text).toMatch(/^Majarra's browser is busy with another chat\. Nothing was done\./);
    expect(answer.text).not.toContain('example.com');
  });
});
