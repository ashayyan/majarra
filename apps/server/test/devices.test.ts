import { createHash, generateKeyPairSync, sign } from 'node:crypto';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { OWN_SERVER_HEADERS, PAIRING_CODE_TTL_MS, ownServerSigningText } from '@majarra/shared';
import { DeviceRegistry, NonceCache, checkSignedRequest, openPairing, pairingFile, usePairingCode } from '../src/devices.js';

const dirs: string[] = [];
const temp = (): string => {
  const dir = mkdtempSync(path.join(tmpdir(), 'majarra-dev-'));
  dirs.push(dir);
  return dir;
};
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

describe('pairing code', () => {
  it('works once', () => {
    const dir = temp();
    const code = openPairing(dir, 1000);
    expect(code).toMatch(/^[0-9A-HJKMNP-TV-Z]{12}$/);
    expect(usePairingCode(dir, code, 2000)).toBe('ok');
    expect(usePairingCode(dir, code, 3000)).toBe('closed');
  });

  it('expires after ten minutes', () => {
    const dir = temp();
    const code = openPairing(dir, 1000);
    expect(usePairingCode(dir, code, 1000 + PAIRING_CODE_TTL_MS + 1)).toBe('closed');
    expect(existsSync(pairingFile(dir))).toBe(false);
  });

  it('is burned after five wrong tries, even for the right code after', () => {
    const dir = temp();
    const code = openPairing(dir, 1000);
    for (let i = 0; i < 5; i += 1) expect(usePairingCode(dir, 'AAAAAAAAAAAA', 1000)).toBe('refused');
    expect(usePairingCode(dir, code, 1000)).toBe('closed');
  });

  it('is closed when none was opened', () => {
    expect(usePairingCode(temp(), 'AAAAAAAAAAAA')).toBe('closed');
  });
});

describe('signed requests', () => {
  const setup = () => {
    const dir = temp();
    const { publicKey, privateKey } = generateKeyPairSync('ed25519');
    const registry = new DeviceRegistry(dir);
    const device = registry.add({ name: 'PC', publicKey: publicKey.export({ format: 'der', type: 'spki' }).toString('base64') });
    const signed = (input: { method?: string; path?: string; body?: string; time?: number; nonce?: string; key?: typeof privateKey; id?: string }) => {
      const method = input.method ?? 'GET';
      const p = input.path ?? '/v1/status';
      const body = Buffer.from(input.body ?? '');
      const time = String(input.time ?? 1_765_540_000_000);
      const nonce = input.nonce ?? 'nonce-0123456789abcdef';
      const bodySha256 = createHash('sha256').update(body).digest('hex');
      const signature = sign(null, Buffer.from(ownServerSigningText({ method, path: p, time, nonce, bodySha256 })), input.key ?? privateKey).toString('base64');
      return {
        method,
        path: p,
        body,
        headers: {
          [OWN_SERVER_HEADERS.device]: input.id ?? device.id,
          [OWN_SERVER_HEADERS.time]: time,
          [OWN_SERVER_HEADERS.nonce]: nonce,
          [OWN_SERVER_HEADERS.signature]: signature,
        },
      };
    };
    return { dir, registry, device, signed, nonces: new NonceCache() };
  };
  const now = 1_765_540_000_000;

  it('accepts a fresh signature from a paired device, once', () => {
    const { registry, nonces, signed, device } = setup();
    const req = signed({});
    expect(checkSignedRequest({ registry, nonces, ...req, now })).toEqual({ ok: true, device });
    expect(checkSignedRequest({ registry, nonces, ...req, now })).toEqual({ ok: false, error: 'REPLAYED' });
  });

  it('refuses a changed body, path or method', () => {
    const { registry, nonces, signed } = setup();
    const req = signed({ method: 'POST', path: '/v1/routines', body: '{"a":1}' });
    expect(checkSignedRequest({ registry, nonces, ...req, body: Buffer.from('{"a":2}'), now }).ok).toBe(false);
    expect(checkSignedRequest({ registry, nonces, ...req, path: '/v1/keys/openai', now })).toEqual({ ok: false, error: 'BAD_SIGNATURE' });
    expect(checkSignedRequest({ registry, nonces, ...req, method: 'DELETE', now })).toEqual({ ok: false, error: 'BAD_SIGNATURE' });
    // The good request still goes through: a bad signature never uses up its nonce.
    expect(checkSignedRequest({ registry, nonces, ...req, now }).ok).toBe(true);
  });

  it('refuses another key, an unknown device, a stale clock and missing headers', () => {
    const { registry, nonces, signed } = setup();
    const other = generateKeyPairSync('ed25519').privateKey;
    expect(checkSignedRequest({ registry, nonces, ...signed({ key: other }), now })).toEqual({ ok: false, error: 'BAD_SIGNATURE' });
    expect(checkSignedRequest({ registry, nonces, ...signed({ id: '00000000-0000-4000-8000-000000000000' }), now })).toEqual({ ok: false, error: 'UNKNOWN_DEVICE' });
    expect(checkSignedRequest({ registry, nonces, ...signed({ time: now - 120_000 }), now })).toEqual({ ok: false, error: 'STALE' });
    expect(checkSignedRequest({ registry, nonces, method: 'GET', path: '/v1/status', body: Buffer.alloc(0), headers: {}, now })).toEqual({ ok: false, error: 'UNSIGNED' });
  });

  it('forgets a removed device, also after a restart', () => {
    const { dir, registry, nonces, signed, device } = setup();
    expect(new DeviceRegistry(dir).get(device.id)).toEqual(device);
    registry.remove(device.id);
    expect(checkSignedRequest({ registry, nonces, ...signed({}), now })).toEqual({ ok: false, error: 'UNKNOWN_DEVICE' });
    expect(new DeviceRegistry(dir).list()).toEqual([]);
  });
});
