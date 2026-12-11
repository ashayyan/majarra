/** P11-B9: the browser channels let the renderer watch and pass control, nothing more. */
import { describe, expect, it } from 'vitest';
import { BROWSER_PLACE_MAX, browserRequestSchemas, browserResponseSchemas, browserStateSchema } from '../src/browser.js';
import { ipcRequestSchemas } from '../src/ipc.js';

describe('browser IPC', () => {
  it('is part of the allowlist', () => {
    for (const ch of Object.keys(browserRequestSchemas)) expect(ch in ipcRequestSchemas).toBe(true);
  });

  it('control calls take no arguments, so no address, click or text can be sent', () => {
    for (const ch of ['browser.get', 'browser.takeControl', 'browser.handBack', 'browser.close'] as const) {
      expect(browserRequestSchemas[ch].safeParse({}).success).toBe(true);
      expect(browserRequestSchemas[ch].safeParse({ url: 'https://example.com/' }).success).toBe(false);
    }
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
    const ok = { open: true, url: 'https://example.com/', control: 'person', step: 'Sign in' };
    expect(browserStateSchema.safeParse(ok).success).toBe(true);
    expect(browserStateSchema.safeParse({ ...ok, control: 'admin' }).success).toBe(false);
    expect(browserStateSchema.safeParse({ ...ok, step: 'x'.repeat(201) }).success).toBe(false);
    expect(browserStateSchema.safeParse({ ...ok, extra: 1 }).success).toBe(false);
    expect(browserResponseSchemas['browser.place'].safeParse({ placed: true }).success).toBe(true);
  });
});
