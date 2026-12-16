import { createPrivateKey, createPublicKey, sign, verify } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { formatPairingText, generateDeviceKey, parsePairingText } from '../../src/index.js';

const info = { host: 'my.server.example', port: 47720, fingerprint: 'ab'.repeat(32), code: '0123456789AB' };

describe('pairing text', () => {
  it('round-trips the address, certificate pin and code', () => {
    const text = formatPairingText(info);
    expect(text.startsWith('majarra-pair:1:')).toBe(true);
    expect(parsePairingText(`  ${text}\n`)).toEqual(info);
    expect(parsePairingText(formatPairingText({ ...info, host: '[2001:db8::1]' }))?.host).toBe('[2001:db8::1]');
  });

  it('refuses a text that lost a character or carries a bad field', () => {
    const text = formatPairingText(info);
    expect(parsePairingText(text.slice(0, -2))).toBeNull();
    expect(parsePairingText('hello')).toBeNull();
    expect(parsePairingText(formatPairingText({ ...info, code: 'ILOU00000000' }))).toBeNull();
    expect(parsePairingText(formatPairingText({ ...info, fingerprint: 'zz' }))).toBeNull();
    expect(parsePairingText(formatPairingText({ ...info, host: 'a b' }))).toBeNull();
    expect(parsePairingText(formatPairingText({ ...info, port: 0 }))).toBeNull();
  });
});

describe('device key', () => {
  it('is an Ed25519 pair whose public half verifies its signatures', () => {
    const key = generateDeviceKey();
    expect(key.publicKey).toMatch(/^[A-Za-z0-9+/]{59}[A-Za-z0-9+/=]$/);
    const pub = createPublicKey({ key: Buffer.from(key.publicKey, 'base64'), format: 'der', type: 'spki' });
    expect(pub.asymmetricKeyType).toBe('ed25519');
    const sig = sign(null, Buffer.from('x'), createPrivateKey(key.privateKeyPem));
    expect(verify(null, Buffer.from('x'), pub, sig)).toBe(true);
    expect(generateDeviceKey().publicKey).not.toBe(key.publicKey);
  });
});
