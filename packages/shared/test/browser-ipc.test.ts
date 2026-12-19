/** P11-B9: the browser channels let the renderer watch and pass control, nothing more. */
import { describe, expect, it } from 'vitest';
import { BROWSER_PLACE_MAX, BROWSER_TABS_MAX, browserRequestSchemas, browserResponseSchemas, browserStateSchema } from '../src/browser.js';
import { ipcRequestSchemas } from '../src/ipc.js';

const BOT = '0b5f3a52-6f0e-4b5c-9a7e-1c2d3e4f5a6b';

describe('browser IPC', () => {
  it('is part of the allowlist', () => {
    for (const ch of Object.keys(browserRequestSchemas)) expect(ch in ipcRequestSchemas).toBe(true);
  });

  it('control calls take only whose browser, so no address, click or text can be sent', () => {
    for (const ch of ['browser.get', 'browser.takeControl', 'browser.handBack', 'browser.close', 'browser.clear'] as const) {
      expect(browserRequestSchemas[ch].safeParse({}).success).toBe(true);
      expect(browserRequestSchemas[ch].safeParse({ botId: null }).success).toBe(true);
      expect(browserRequestSchemas[ch].safeParse({ botId: BOT }).success).toBe(true);
      expect(browserRequestSchemas[ch].safeParse({ botId: '../majarra' }).success).toBe(false);
      expect(browserRequestSchemas[ch].safeParse({ url: 'https://example.com/' }).success).toBe(false);
    }
  });

  it("the person's steps are a known action with a bounded address or tab, and nothing else", () => {
    const act = browserRequestSchemas['browser.act'];
    expect(act.safeParse({ botId: BOT, action: 'go', url: 'https://example.com/' }).success).toBe(true);
    expect(act.safeParse({ action: 'switchTab', tabId: 3 }).success).toBe(true);
    expect(act.safeParse({ action: 'paste' }).success).toBe(true);
    expect(act.safeParse({ action: 'type', text: 'x' }).success).toBe(false);
    expect(act.safeParse({ action: 'click' }).success).toBe(false);
    expect(act.safeParse({ action: 'go', url: 'x'.repeat(2049) }).success).toBe(false);
    expect(act.safeParse({ action: 'switchTab', tabId: 0 }).success).toBe(false);
    expect(act.safeParse({ action: 'switchTab', tabId: 1.5 }).success).toBe(false);
  });

  it('place takes whole, bounded numbers only', () => {
    const place = browserRequestSchemas['browser.place'];
    expect(place.safeParse({ visible: true, x: 0, y: 40, width: 800, height: 600 }).success).toBe(true);
    expect(place.safeParse({ visible: true, x: -1, y: 0, width: 1, height: 1 }).success).toBe(false);
    expect(place.safeParse({ visible: true, x: 0.5, y: 0, width: 1, height: 1 }).success).toBe(false);
    expect(place.safeParse({ visible: true, x: 0, y: 0, width: BROWSER_PLACE_MAX + 1, height: 1 }).success).toBe(false);
    expect(place.safeParse({ visible: true, x: 0, y: 0, width: 1, height: 1, url: 'x' }).success).toBe(false);
  });

  it('state is strict and bounded', () => {
    const tab = { id: 1, url: 'https://example.com/', title: 'Example', active: true };
    const ok = {
      open: true,
      url: 'https://example.com/',
      control: 'person',
      step: 'Sign in',
      botId: BOT,
      title: 'Example',
      tabs: [tab],
      canGoBack: false,
      canGoForward: false,
    };
    expect(browserStateSchema.safeParse({ ...ok, botId: null }).success).toBe(true);
    expect(browserStateSchema.safeParse({ ...ok, tabs: Array.from({ length: BROWSER_TABS_MAX + 1 }, (_, i) => ({ ...tab, id: i + 1 })) }).success).toBe(false);
    expect(browserStateSchema.safeParse({ ...ok, tabs: [{ ...tab, extra: 1 }] }).success).toBe(false);
    expect(browserStateSchema.safeParse({ ...ok, title: 'x'.repeat(301) }).success).toBe(false);
    expect(browserResponseSchemas['browser.act'].safeParse({ done: false, problem: 'tab-limit', view: ok }).success).toBe(true);
    expect(browserResponseSchemas['browser.act'].safeParse({ done: false, problem: 'other', view: ok }).success).toBe(false);
    expect(browserStateSchema.safeParse(ok).success).toBe(true);
    expect(browserStateSchema.safeParse({ ...ok, control: 'admin' }).success).toBe(false);
    expect(browserStateSchema.safeParse({ ...ok, step: 'x'.repeat(201) }).success).toBe(false);
    expect(browserStateSchema.safeParse({ ...ok, extra: 1 }).success).toBe(false);
    expect(browserResponseSchemas['browser.place'].safeParse({ placed: true }).success).toBe(true);
  });
});
