import { describe, expect, it } from 'vitest';
import { OWN_SERVER_IPC_ERRORS, ownServerResponseSchemas, ownServerViewSchema, parseIpcRequest } from '../src/index.js';

// P10-B5: the desktop's own-server channels carry no pairing text, device key or API key.
const VIEW = {
  server: { host: 'vps.example.com', port: 47720, version: '0.1.0', pairedAt: '2026-12-13T10:00:00.000Z' },
  reachable: true,
  keysHere: ['openai'],
  keysThere: [],
  routines: [{ id: '00000000-0000-4000-8000-0000000000e1', name: 'Morning', engine: 'openai', enabled: true, nextRunAt: null, lastStatus: null, lastAt: null }],
};

describe('own-server IPC', () => {
  it('takes no text in the pairing call and only a known engine for keys', () => {
    expect(parseIpcRequest('ownServer.pastePairing', {}).ok).toBe(true);
    expect(parseIpcRequest('ownServer.pastePairing', { text: 'majarra-pair:1:x' }).ok).toBe(false);
    expect(parseIpcRequest('ownServer.sendKey', { engine: 'openai' }).ok).toBe(true);
    expect(parseIpcRequest('ownServer.sendKey', { engine: 'openai', key: 'sk-x' }).ok).toBe(false);
    expect(parseIpcRequest('ownServer.sendKey', { engine: 'claude' }).ok).toBe(false);
    expect(parseIpcRequest('ownServer.runRoutine', { id: 'not-a-uuid' }).ok).toBe(false);
    expect(parseIpcRequest('ownServer.pushRoutine', { routineId: 'r1' }).ok).toBe(true);
  });

  it('answers every channel with the view, which holds no key', () => {
    expect(ownServerViewSchema.parse(VIEW)).toEqual(VIEW);
    expect(ownServerViewSchema.safeParse({ ...VIEW, privateKeyPem: 'x' }).success).toBe(false);
    expect(ownServerViewSchema.safeParse({ ...VIEW, server: { ...VIEW.server, fingerprint: 'ab' } }).success).toBe(false);
    expect(Object.keys(ownServerResponseSchemas)).toHaveLength(8);
    expect(OWN_SERVER_IPC_ERRORS).toContain('OWN_SERVER_NO_KEY');
  });
});
