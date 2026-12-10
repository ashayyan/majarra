import { describe, expect, it, vi } from 'vitest';
import { createRendererApi } from '../src/preload-api.js';

describe('createRendererApi', () => {
  it('forwards allowlisted channels to main', async () => {
    const invoke = vi.fn(async () => ({ ok: true, data: { pong: true } }));
    const api = createRendererApi(invoke);
    await expect(api.invoke('app.ping', {})).resolves.toEqual({ ok: true, data: { pong: true } });
    expect(invoke).toHaveBeenCalledWith('app.ping', {});
  });

  it('refuses unknown channels without calling main', async () => {
    const invoke = vi.fn();
    const api = createRendererApi(invoke);
    await expect(api.invoke('shell.exec' as never, {} as never)).resolves.toMatchObject({
      ok: false,
      error: { code: 'UNKNOWN_CHANNEL' },
    });
    expect(invoke).not.toHaveBeenCalled();
  });

  it('exposes only invoke and a frozen channel list', () => {
    const api = createRendererApi(vi.fn());
    expect(Object.keys(api).sort()).toEqual(['channels', 'invoke']);
    expect(Object.isFrozen(api)).toBe(true);
    expect(Object.isFrozen(api.channels)).toBe(true);
  });
});
