import { describe, expect, it, vi } from 'vitest';
import { createRendererApi, type SubscribeFn } from '../src/preload-api.js';

const noSubscribe: SubscribeFn = () => () => undefined;

describe('createRendererApi', () => {
  it('forwards allowlisted channels to main', async () => {
    const invoke = vi.fn(async () => ({ ok: true, data: { pong: true } }));
    const api = createRendererApi(invoke, noSubscribe);
    await expect(api.invoke('app.ping', {})).resolves.toEqual({ ok: true, data: { pong: true } });
    expect(invoke).toHaveBeenCalledWith('app.ping', {});
  });

  it('refuses unknown channels without calling main', async () => {
    const invoke = vi.fn();
    const api = createRendererApi(invoke, noSubscribe);
    await expect(api.invoke('shell.exec' as never, {} as never)).resolves.toMatchObject({
      ok: false,
      error: { code: 'UNKNOWN_CHANNEL' },
    });
    expect(invoke).not.toHaveBeenCalled();
  });

  it('exposes only invoke, onRunEvent and a frozen channel list', () => {
    const api = createRendererApi(vi.fn(), noSubscribe);
    expect(Object.keys(api).sort()).toEqual(['channels', 'invoke', 'onRunEvent']);
    expect(Object.isFrozen(api)).toBe(true);
    expect(Object.isFrozen(api.channels)).toBe(true);
  });
});

describe('onRunEvent', () => {
  it('subscribes on run.event only and hands the listener just the payload', () => {
    let handler: ((payload: unknown) => void) | undefined;
    const unsubscribe = vi.fn();
    const subscribe = vi.fn((channel: string, h: (payload: unknown) => void) => {
      handler = h;
      return unsubscribe;
    });
    const api = createRendererApi(vi.fn(), subscribe);
    const listener = vi.fn();
    const off = api.onRunEvent(listener);

    expect(subscribe).toHaveBeenCalledWith('run.event', expect.any(Function));
    handler?.({ threadId: 't', event: { seq: 0 } });
    expect(listener).toHaveBeenCalledWith({ threadId: 't', event: { seq: 0 } });
    expect(listener.mock.calls[0]).toHaveLength(1);

    off();
    expect(unsubscribe).toHaveBeenCalledTimes(1);
    off();
    expect(unsubscribe).toHaveBeenCalledTimes(1);
  });

  it('refuses a listener that is not a function', () => {
    const subscribe = vi.fn(noSubscribe);
    const api = createRendererApi(vi.fn(), subscribe);
    expect(() => api.onRunEvent('alert(1)' as never)).toThrow(TypeError);
    expect(subscribe).not.toHaveBeenCalled();
  });

  it('isolates a throwing listener from the IPC layer', () => {
    let handler: ((payload: unknown) => void) | undefined;
    const api = createRendererApi(vi.fn(), (_c, h) => {
      handler = h;
      return () => undefined;
    });
    api.onRunEvent(() => {
      throw new Error('ui bug');
    });
    expect(() => handler?.({})).not.toThrow();
  });
});
