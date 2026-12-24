import { describe, expect, it, vi } from 'vitest';
import { MAX_CLIPBOARD_TEXT } from '@majarra/shared';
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

  it('exposes only invoke, the fifteen push listeners, copyText and a frozen channel list', () => {
    const api = createRendererApi(vi.fn(), noSubscribe);
    expect(Object.keys(api).sort()).toEqual([
      'channels',
      'copyText',
      'invoke',
      'onAskBarDraft',
      'onAuditAppended',
      'onBoardChanged',
      'onDeepLink',
      'onFilesChanged',
      'onJobUpdated',
      'onRoutineFired',
      'onRunEvent',
      'onSideEvent',
      'onTeamUpdated',
      'onThreadChanged',
      'onThreadUpdated',
      'onToolOutput',
      'onUpdatesChanged',
      'onUsageUpdated',
    ]);
    expect(Object.isFrozen(api)).toBe(true);
    expect(Object.isFrozen(api.channels)).toBe(true);
  });
});

describe('onUpdatesChanged (P5-B3)', () => {
  it('subscribes on updates.changed only and hands the listener just the payload', () => {
    let handler: ((payload: unknown) => void) | undefined;
    const subscribe = vi.fn((_channel: string, h: (payload: unknown) => void) => {
      handler = h;
      return () => undefined;
    });
    const api = createRendererApi(vi.fn(), subscribe);
    const listener = vi.fn();
    api.onUpdatesChanged(listener);
    expect(subscribe).toHaveBeenCalledWith('updates.changed', expect.any(Function));
    handler?.({ state: 'ready' });
    expect(listener).toHaveBeenCalledWith({ state: 'ready' });
  });
});

describe('the pushes of packages 1 to 6', () => {
  it.each([
    ['onBoardChanged', 'board.changed'],
    ['onFilesChanged', 'files.changed'],
    ['onTeamUpdated', 'team.updated'],
    ['onThreadChanged', 'thread.changed'],
    ['onSideEvent', 'side.event'],
    ['onToolOutput', 'run.toolOutput'],
  ] as const)('%s subscribes on %s only and hands the listener just the payload', (name, channel) => {
    let handler: ((payload: unknown) => void) | undefined;
    const subscribe = vi.fn((_channel: string, h: (payload: unknown) => void) => {
      handler = h;
      return () => undefined;
    });
    const listener = vi.fn();
    createRendererApi(vi.fn(), subscribe)[name](listener);
    expect(subscribe).toHaveBeenCalledWith(channel, expect.any(Function));
    handler?.({ threadId: 't' });
    expect(listener.mock.calls).toEqual([[{ threadId: 't' }]]);
  });
});

describe('onRoutineFired (P5-B1)', () => {
  it('subscribes on routine.fired only and hands the listener just the payload', () => {
    let handler: ((payload: unknown) => void) | undefined;
    const subscribe = vi.fn((_channel: string, h: (payload: unknown) => void) => {
      handler = h;
      return () => undefined;
    });
    const api = createRendererApi(vi.fn(), subscribe);
    const listener = vi.fn(() => {
      throw new Error('renderer bug');
    });
    api.onRoutineFired(listener);
    expect(subscribe).toHaveBeenCalledWith('routine.fired', expect.any(Function));
    // A throwing listener never breaks delivery.
    expect(() => handler?.({ routineId: 'r', status: 'running' })).not.toThrow();
    expect(listener).toHaveBeenCalledWith({ routineId: 'r', status: 'running' });
  });
});

describe('onAuditAppended (P4-F1)', () => {
  it('subscribes on audit.appended only and hands the listener just the payload', () => {
    let handler: ((payload: unknown) => void) | undefined;
    const subscribe = vi.fn((_channel: string, h: (payload: unknown) => void) => {
      handler = h;
      return () => undefined;
    });
    const api = createRendererApi(vi.fn(), subscribe);
    const listener = vi.fn(() => {
      throw new Error('renderer bug');
    });
    api.onAuditAppended(listener);
    expect(subscribe).toHaveBeenCalledWith('audit.appended', expect.any(Function));
    expect(() => handler?.({ id: 1, kind: 'tool_call' })).not.toThrow();
    expect(listener).toHaveBeenCalledWith({ id: 1, kind: 'tool_call' });
  });
});

describe('onJobUpdated (P11-F1)', () => {
  it('subscribes on job.updated only and hands the listener just the payload', () => {
    let handler: ((payload: unknown) => void) | undefined;
    const subscribe = vi.fn((_channel: string, h: (payload: unknown) => void) => {
      handler = h;
      return () => undefined;
    });
    const api = createRendererApi(vi.fn(), subscribe);
    const listener = vi.fn(() => {
      throw new Error('renderer bug');
    });
    api.onJobUpdated(listener);
    expect(subscribe).toHaveBeenCalledWith('job.updated', expect.any(Function));
    expect(() => handler?.({ id: 'j', status: 'running' })).not.toThrow();
    expect(listener).toHaveBeenCalledWith({ id: 'j', status: 'running' });
  });
});

describe('onAskBarDraft (P12-B1)', () => {
  it('subscribes on askBar.draft only and hands the listener just the payload', () => {
    let handler: ((payload: unknown) => void) | undefined;
    const subscribe = vi.fn((_channel: string, h: (payload: unknown) => void) => {
      handler = h;
      return () => undefined;
    });
    const api = createRendererApi(vi.fn(), subscribe);
    const listener = vi.fn();
    api.onAskBarDraft(listener);
    expect(subscribe).toHaveBeenCalledWith('askBar.draft', expect.any(Function));
    handler?.({ text: 'What is this?' });
    expect(listener).toHaveBeenCalledWith({ text: 'What is this?' });
  });
});

describe('onDeepLink (P12-I5)', () => {
  it('subscribes on deepLink.open only and hands the listener just the payload', () => {
    let handler: ((payload: unknown) => void) | undefined;
    const subscribe = vi.fn((_channel: string, h: (payload: unknown) => void) => {
      handler = h;
      return () => undefined;
    });
    const api = createRendererApi(vi.fn(), subscribe);
    const listener = vi.fn();
    api.onDeepLink(listener);
    expect(subscribe).toHaveBeenCalledWith('deepLink.open', expect.any(Function));
    handler?.({ kind: 'new' });
    expect(listener).toHaveBeenCalledWith({ kind: 'new' });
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

describe('onThreadUpdated', () => {
  it('subscribes on thread.updated only and hands the listener just the payload', () => {
    let handler: ((payload: unknown) => void) | undefined;
    const unsubscribe = vi.fn();
    const subscribe = vi.fn((_channel: string, h: (payload: unknown) => void) => {
      handler = h;
      return unsubscribe;
    });
    const api = createRendererApi(vi.fn(), subscribe);
    const listener = vi.fn();
    const off = api.onThreadUpdated(listener);

    expect(subscribe).toHaveBeenCalledWith('thread.updated', expect.any(Function));
    handler?.({ threadId: 't', title: 'Plan' });
    expect(listener).toHaveBeenCalledWith({ threadId: 't', title: 'Plan' });
    expect(listener.mock.calls[0]).toHaveLength(1);

    off();
    off();
    expect(unsubscribe).toHaveBeenCalledTimes(1);
  });

  it('refuses a listener that is not a function', () => {
    const subscribe = vi.fn(noSubscribe);
    const api = createRendererApi(vi.fn(), subscribe);
    expect(() => api.onThreadUpdated(42 as never)).toThrow(TypeError);
    expect(subscribe).not.toHaveBeenCalled();
  });

  it('isolates a throwing listener from the IPC layer', () => {
    let handler: ((payload: unknown) => void) | undefined;
    const api = createRendererApi(vi.fn(), (_c, h) => {
      handler = h;
      return () => undefined;
    });
    api.onThreadUpdated(() => {
      throw new Error('ui bug');
    });
    expect(() => handler?.({})).not.toThrow();
  });
});

describe('copyText', () => {
  it('sends the text to main and reports whether it was copied', async () => {
    const copy = vi.fn(async () => ({ ok: true, data: { copied: true } }));
    const api = createRendererApi(vi.fn(), noSubscribe, copy);
    await expect(api.copyText('claude login')).resolves.toBe(true);
    expect(copy).toHaveBeenCalledWith({ text: 'claude login' });
  });

  it('reports false when main refuses or the call fails', async () => {
    await expect(
      createRendererApi(vi.fn(), noSubscribe, async () => ({ ok: false, error: { code: 'INTERNAL' } })).copyText('a'),
    ).resolves.toBe(false);
    await expect(
      createRendererApi(vi.fn(), noSubscribe, () => Promise.reject(new Error('gone'))).copyText('a'),
    ).resolves.toBe(false);
  });

  it('refuses empty, oversized or non-string text without calling main', async () => {
    const copy = vi.fn();
    const api = createRendererApi(vi.fn(), noSubscribe, copy);
    await expect(api.copyText('')).resolves.toBe(false);
    await expect(api.copyText('x'.repeat(MAX_CLIPBOARD_TEXT + 1))).resolves.toBe(false);
    await expect(api.copyText(42 as never)).resolves.toBe(false);
    expect(copy).not.toHaveBeenCalled();
  });
});
