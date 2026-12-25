/**
 * God mode over IPC (2026-12-17): only the window turns it on, and only with the typed phrase;
 * the request is refused before main runs anything when the phrase is missing or wrong.
 */
import { describe, expect, it } from 'vitest';
import { GodMode, MemoryAllowRules } from '@majarra/core';
import type { GodModeForIpc } from '../src/god-handlers.js';
import { createDefaultHandlers } from '../src/handlers.js';
import { createIpcDispatcher } from '../src/ipc-router.js';

const T = '11111111-1111-4111-8111-111111111111';

function setup() {
  const god = new GodMode({});
  const ipc: Pick<GodModeForIpc, 'state' | 'enable' | 'stop'> = {
    state: () => god.state(),
    enable: (input) => {
      god.enable(input);
      return god.state();
    },
    stop: (id) => {
      god.stop(id, 'person');
      return god.state();
    },
  };
  return createIpcDispatcher(createDefaultHandlers({ appVersion: '0.0.0', godMode: ipc as GodModeForIpc }));
}

const enable = { scope: { kind: 'chat', threadId: T }, minutes: 60, untilJobEnd: true, cap: 100, currency: 'SAR' };

describe('godMode.* over IPC', () => {
  it('is off until enabled', async () => {
    const dispatch = setup();
    expect(await dispatch('godMode.get', {})).toEqual({ ok: true, data: { sessions: [], paymentReady: false } });
  });

  it('refuses to turn on without the phrase, or with the wrong one', async () => {
    const dispatch = setup();
    for (const phrase of [undefined, '', 'ok', 'I take the risks!!! no']) {
      const res = await dispatch('godMode.enable', { ...enable, ...(phrase !== undefined && { phrase }) });
      expect(res.ok).toBe(false);
    }
    expect(await dispatch('godMode.get', {})).toMatchObject({ ok: true, data: { sessions: [] } });
  });

  it('turns on with the phrase, and Stop turns it off', async () => {
    const dispatch = setup();
    const on = await dispatch('godMode.enable', { ...enable, phrase: 'I take the risk' });
    expect(on).toMatchObject({ ok: true, data: { sessions: [{ scope: { kind: 'chat', threadId: T }, cap: 100, currency: 'SAR', spent: 0 }] } });
    expect(await dispatch('godMode.stop', {})).toMatchObject({ ok: true, data: { sessions: [] } });
  });

  it('a window longer than the offered ones, or a cap over the limit, is refused', async () => {
    const dispatch = setup();
    expect((await dispatch('godMode.enable', { ...enable, minutes: 600, phrase: 'I take the risk' })).ok).toBe(false);
    expect((await dispatch('godMode.enable', { ...enable, cap: 1e9, phrase: 'I take the risk' })).ok).toBe(false);
  });
});

describe('settings.addNeverRule', () => {
  const scope = { kind: 'command', tool: 'Bash', value: 'git push' };

  it('keeps a step from ever running, for one bot or for all', async () => {
    const allowRules = new MemoryAllowRules();
    const dispatch = createIpcDispatcher(createDefaultHandlers({ appVersion: '0.0.0', allowRules }));
    await expect(dispatch('settings.addNeverRule', { botId: '*', scope })).resolves.toMatchObject({ ok: true, data: { rule: { botId: '*', scope, effect: 'never' } } });
    expect(allowRules.list()).toMatchObject([{ effect: 'never' }]);
  });

  it('is not ready without the rules', async () => {
    const dispatch = createIpcDispatcher(createDefaultHandlers({ appVersion: '0.0.0' }));
    await expect(dispatch('settings.addNeverRule', { botId: null, scope })).resolves.toMatchObject({ ok: false, error: { code: 'NOT_IMPLEMENTED' } });
  });
});
