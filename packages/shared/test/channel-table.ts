import { expect, it } from 'vitest';
import type { IpcChannelName } from '../src/channels.js';
import { isIpcChannel, parseIpcRequest } from '../src/ipc.js';

export const ID = '3f2504e0-4f89-41d3-9a0c-0305e82c3301';
export const AT = '2026-12-24T10:00:00.000Z';

/** For each channel of a package: one request main takes and one it refuses. An extra key is refused too. */
export function checkChannels<C extends IpcChannelName>(schemas: Record<C, unknown>, table: Record<C, { good: object; bad: unknown }>): void {
  it('is the whole list of its channels', () => {
    expect(Object.keys(table).sort()).toEqual(Object.keys(schemas).sort());
  });
  it.each(Object.entries<{ good: object; bad: unknown }>(table))('%s takes a good request and refuses a bad one', (channel, { good, bad }) => {
    expect(isIpcChannel(channel)).toBe(true);
    expect(parseIpcRequest(channel, good)).toMatchObject({ ok: true, channel });
    expect(parseIpcRequest(channel, bad)).toMatchObject({ ok: false, error: { code: 'INVALID_PAYLOAD' } });
    expect(parseIpcRequest(channel, { ...good, extra: 1 })).toMatchObject({ ok: false, error: { code: 'INVALID_PAYLOAD' } });
  });
}

/** A push reader takes the payload as it is, refuses an extra key, and names a wrong field without its value. */
export function checkPush(parse: (payload: unknown) => { ok: true; payload: unknown } | { ok: false; issues: { path: string; code: string }[] }, good: object): void {
  expect(parse(good)).toEqual({ ok: true, payload: good });
  const wrong = parse({ ...good, extra: 'sk-secret' });
  expect(wrong.ok).toBe(false);
  expect(JSON.stringify(wrong)).not.toContain('sk-secret');
  expect(parse(null).ok).toBe(false);
}
