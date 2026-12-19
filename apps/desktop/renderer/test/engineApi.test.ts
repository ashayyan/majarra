import { describe, expect, it, vi } from 'vitest';
import { IPC_CHANNEL_NAMES } from '../../../../packages/shared/src/channels';
import { BRIDGE_CHANNELS, type MajarraBridge } from '../src/bridge';
import { ENGINES } from '../src/engines/detect';
import { detectEngine, installedEngines, isAllowedVendorUrl, openVendorPage } from '../src/engines/api';
import { createMockBridge } from '../src/mockBridge';

function bridgeWith(invoke: MajarraBridge['invoke'], extra: Partial<MajarraBridge> = {}): MajarraBridge {
  return { channels: BRIDGE_CHANNELS, invoke, ...extra };
}

describe('bridge channels (P1-F4b)', () => {
  it('mirror the shared allowlist, engine.detect included', () => {
    expect([...BRIDGE_CHANNELS]).toEqual([...IPC_CHANNEL_NAMES]);
  });
});

describe('detectEngine', () => {
  it('calls engine.detect with an empty payload and returns the state', async () => {
    const invoke = vi.fn().mockResolvedValue({ ok: true, data: { state: 'signed_out', version: '2.1.0' } });
    expect(await detectEngine(bridgeWith(invoke))).toEqual({
      kind: 'detected',
      result: { state: 'signed_out', version: '2.1.0' },
    });
    expect(invoke).toHaveBeenCalledWith('engine.detect', {});
  });

  it.each(['not_installed', 'signed_out', 'ready', 'unsupported_version'] as const)('accepts %s', async (state) => {
    const invoke = vi.fn().mockResolvedValue({ ok: true, data: { state } });
    expect(await detectEngine(bridgeWith(invoke))).toEqual({ kind: 'detected', result: { state } });
  });

  it.each([
    ['a main-side error', { ok: false, error: { code: 'NOT_IMPLEMENTED', message: 'x' } }],
    ['an unknown state', { ok: true, data: { state: 'hacked' } }],
    ['a credential field', { ok: true, data: { state: 'ready', token: 'sk-ant-secret' } }],
    ['a non-string version', { ok: true, data: { state: 'ready', version: 2 } }],
    ['no envelope', 'ready'],
  ])('turns %s into an error, never passing extra fields on', async (_name, answer) => {
    const invoke = vi.fn().mockResolvedValue(answer);
    expect(await detectEngine(bridgeWith(invoke))).toEqual({ kind: 'error' });
  });

  it('turns a rejected call into an error', async () => {
    const invoke = vi.fn().mockRejectedValue(new Error('boom'));
    expect(await detectEngine(bridgeWith(invoke))).toEqual({ kind: 'error' });
  });
});

describe('isAllowedVendorUrl', () => {
  it('allows the vendor pages the connect screen links to', () => {
    for (const engine of Object.values(ENGINES)) expect(isAllowedVendorUrl(engine.installUrl), engine.id).toBe(true);
  });

  it.each([
    'http://docs.claude.com/en/docs/claude-code/setup',
    'https://docs.claude.com.evil.example/setup',
    'https://evil.example/?u=https://docs.claude.com',
    'file:///C:/Windows/System32/calc.exe',
    'javascript:alert(1)',
    'https://user:pass@docs.claude.com/',
    'not a url',
  ])('refuses %s', (url) => {
    expect(isAllowedVendorUrl(url)).toBe(false);
  });
});

describe('openVendorPage', () => {
  const url = ENGINES.claude.installUrl;

  it('hands an allowed https url to the preload openExternal', async () => {
    const openExternal = vi.fn().mockResolvedValue({ ok: true, data: null });
    expect(await openVendorPage(bridgeWith(vi.fn(), { openExternal }), url)).toBe(true);
    expect(openExternal).toHaveBeenCalledWith(url);
  });

  it('never calls openExternal for a url off the allowlist', async () => {
    const openExternal = vi.fn().mockResolvedValue({ ok: true });
    expect(await openVendorPage(bridgeWith(vi.fn(), { openExternal }), 'https://evil.example/')).toBe(false);
    expect(openExternal).not.toHaveBeenCalled();
  });

  it('reports failure when the preload has no openExternal yet', async () => {
    expect(await openVendorPage(bridgeWith(vi.fn()), url)).toBe(false);
  });

  it.each([
    ['a refusal', () => Promise.resolve({ ok: false, error: { code: 'FORBIDDEN_URL', message: 'x' } })],
    ['a rejection', () => Promise.reject(new Error('no'))],
  ])('reports failure on %s', async (_name, impl) => {
    expect(await openVendorPage(bridgeWith(vi.fn(), { openExternal: vi.fn(impl) }), url)).toBe(false);
  });
});

describe('mock bridge engine.detect', () => {
  it('answers ready by default and a configured state otherwise', async () => {
    expect(await detectEngine(createMockBridge())).toEqual({ kind: 'detected', result: { state: 'ready', version: '2.1.0' } });
    const mock = createMockBridge({ detect: { state: 'not_installed' } });
    expect(await detectEngine(mock)).toEqual({ kind: 'detected', result: { state: 'not_installed' } });
  });

  it('records openExternal calls', async () => {
    const mock = createMockBridge();
    expect(await openVendorPage(mock, ENGINES.claude.installUrl)).toBe(true);
    expect(mock.opened).toEqual([ENGINES.claude.installUrl]);
  });
});

describe('installedEngines (P3-B6)', () => {
  it('asks engine.installed with an empty payload and keeps known engine ids only', async () => {
    const invoke = vi.fn().mockResolvedValue({ ok: true, data: { engines: ['opencode', '/usr/bin/opencode', 'qwen'] } });
    expect(await installedEngines(bridgeWith(invoke))).toEqual(['opencode']);
    expect(invoke).toHaveBeenCalledWith('engine.installed', {});
  });

  it('reads a refusal, a throw or an off-shape answer as none found', async () => {
    expect(await installedEngines(bridgeWith(vi.fn().mockResolvedValue({ ok: false, error: { code: 'X', message: 'x' } })))).toEqual([]);
    expect(await installedEngines(bridgeWith(vi.fn().mockRejectedValue(new Error('gone'))))).toEqual([]);
    expect(await installedEngines(bridgeWith(vi.fn().mockResolvedValue({ ok: true, data: { engines: 'opencode' } })))).toEqual([]);
  });
});
