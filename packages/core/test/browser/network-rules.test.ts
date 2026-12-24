import { afterEach, describe, expect, it } from 'vitest';
import {
  botAddressProblem,
  botNetworkRules,
  NETWORK_RULES_MAX,
  networkRuleHost,
  NO_NETWORK_RULES,
  setBotNetworkRules,
} from '../../src/browser/address-policy.js';
import { cleanCustomCas, customCaTrusts, UNKNOWN_AUTHORITY } from '../../src/browser/network-trust.js';

afterEach(() => {
  setBotNetworkRules(NO_NETWORK_RULES);
});

const FP_A = `sha256/${'A'.repeat(43)}=`;
const FP_B = `sha256/${'B'.repeat(43)}=`;

describe('bot network rules (P12-E2)', () => {
  it('refuses a denied host and every site under it', () => {
    setBotNetworkRules({ allow: [], deny: ['tracker.example'] });
    expect(botAddressProblem('https://tracker.example/x')).toMatch(/blocked sites/);
    expect(botAddressProblem('https://ads.tracker.example/')).toMatch(/blocked sites/);
    expect(botAddressProblem('https://nottracker.example/')).toBeNull();
    expect(botAddressProblem('https://shop.example/')).toBeNull();
  });

  it('a dot at the end of a name changes nothing', () => {
    setBotNetworkRules({ allow: [], deny: ['blocked.com'] });
    for (const url of ['https://blocked.com./', 'https://www.blocked.com./x']) expect(botAddressProblem(url), url).toContain('blocked sites');
    for (const url of ['https://localhost./', 'https://metadata.google.internal./', 'https://intranet./']) expect(botAddressProblem(url), url).toBe('is not a public address');
    setBotNetworkRules({ allow: ['fine.com'], deny: [] });
    expect(botAddressProblem('https://fine.com./')).toBeNull();
  });

  it('with an allow list, refuses every other site, public addresses by number too', () => {
    setBotNetworkRules({ allow: ['shop.example'], deny: [] });
    expect(botAddressProblem('https://shop.example/')).toBeNull();
    expect(botAddressProblem('https://www.shop.example/cart')).toBeNull();
    expect(botAddressProblem('https://other.example/')).toMatch(/allowed sites/);
    expect(botAddressProblem('https://8.8.8.8/')).toMatch(/allowed sites/);
  });

  it('deny wins over allow', () => {
    setBotNetworkRules({ allow: ['shop.example'], deny: ['pay.shop.example'] });
    expect(botAddressProblem('https://pay.shop.example/')).toMatch(/blocked sites/);
  });

  it('never loosens the plain limits: an allowed site still needs https and a public host', () => {
    setBotNetworkRules({ allow: ['shop.example', 'intranet.lan'], deny: [] });
    expect(botAddressProblem('http://shop.example/')).toMatch(/https/);
    expect(botAddressProblem('https://intranet.lan/')).toMatch(/public/);
    expect(botAddressProblem('https://10.0.0.1/')).toMatch(/private/);
  });

  it('keeps host names only, in small letters, and drops what is not one', () => {
    const rules = setBotNetworkRules({
      allow: ['Shop.Example', 'https://www.Bank.example/login', '*.cdn.example', 'not a host', '', 'localhost'],
      deny: ['shop.example', 'shop.example'],
    });
    expect(rules.allow).toEqual(['shop.example', 'www.bank.example', 'cdn.example']);
    expect(rules.deny).toEqual(['shop.example']);
    expect(networkRuleHost('a..b')).toBeNull();
    expect(botNetworkRules()).toBe(rules);
  });

  it('keeps at most the cap', () => {
    const many = Array.from({ length: NETWORK_RULES_MAX + 5 }, (_, i) => `s${i}.example`);
    expect(setBotNetworkRules({ allow: [], deny: many }).deny).toHaveLength(NETWORK_RULES_MAX);
  });
});

describe('company authority (P12-E2)', () => {
  const cas = cleanCustomCas([{ fingerprint: FP_A, sites: ['corp.example'] }]);

  it('trusts the authority only where it is set, and only when it signed the chain', () => {
    const check = { host: 'mail.corp.example', verificationResult: UNKNOWN_AUTHORITY, chain: ['leaf', FP_A] };
    expect(customCaTrusts(check, cas)).toBe(true);
    expect(customCaTrusts({ ...check, host: 'bank.example' }, cas)).toBe(false);
    expect(customCaTrusts({ ...check, chain: ['leaf', FP_B] }, cas)).toBe(false);
  });

  it('never mends any other certificate error', () => {
    for (const result of ['net::ERR_CERT_DATE_INVALID', 'net::ERR_CERT_COMMON_NAME_INVALID', 'net::ERR_CERT_REVOKED']) {
      expect(customCaTrusts({ host: 'corp.example', verificationResult: result, chain: [FP_A] }, cas)).toBe(false);
    }
  });

  it('drops an authority with no site or a bad fingerprint', () => {
    expect(
      cleanCustomCas([
        { fingerprint: FP_A, sites: [] },
        { fingerprint: 'sha1/abc', sites: ['corp.example'] },
        { fingerprint: FP_B, sites: ['not a host'] },
        'junk',
      ]),
    ).toEqual([]);
    expect(cleanCustomCas('nope')).toEqual([]);
  });
});
