import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { botAddressProblem, NO_NETWORK_RULES, setBotNetworkRules } from '@majarra/core';
import {
  applyNetworkSettings,
  loadNetworkSettings,
  NETWORK_RULES_FILE,
  readProxy,
  type CertRequestLike,
  type NetworkSessionLike,
} from '../src/network-rules.js';

const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
  setBotNetworkRules(NO_NETWORK_RULES);
});

function dataDir(content?: string): string {
  const dir = mkdtempSync(path.join(tmpdir(), 'majarra-net-'));
  dirs.push(dir);
  if (content !== undefined) writeFileSync(path.join(dir, NETWORK_RULES_FILE), content);
  return dir;
}

const FP = `sha256/${'C'.repeat(43)}=`;

function fakeSession() {
  const calls: { proxy: unknown[]; proc: ((r: CertRequestLike, cb: (code: number) => void) => void) | null | undefined } = {
    proxy: [],
    proc: undefined,
  };
  const s: NetworkSessionLike = {
    setProxy: async (config) => {
      calls.proxy.push(config);
    },
    setCertificateVerifyProc: (proc) => {
      calls.proc = proc;
    },
  };
  return { s, calls };
}

describe('network-rules.json (P12-E2)', () => {
  it('with no file, sets no rules and keeps the system proxy', async () => {
    const skips: string[] = [];
    const settings = loadNetworkSettings(dataDir(), (r) => skips.push(r));
    expect(settings.rules).toEqual({ allow: [], deny: [] });
    expect(skips).toEqual([]);
    const { s, calls } = fakeSession();
    await applyNetworkSettings(s, settings);
    expect(calls.proxy).toEqual([{ mode: 'system' }]);
    expect(calls.proc).toBeNull();
  });

  it('a denied host in the file is refused everywhere the bots go', () => {
    loadNetworkSettings(dataDir(JSON.stringify({ deny: ['tracker.example'] })));
    expect(botAddressProblem('https://tracker.example/')).toMatch(/blocked sites/);
  });

  it('a broken file reads as no rules and is reported', () => {
    const skips: string[] = [];
    loadNetworkSettings(dataDir('{not json'), (r) => skips.push(r));
    expect(skips).toEqual(['not-json']);
    expect(botAddressProblem('https://tracker.example/')).toBeNull();
  });

  it('takes a plain proxy and refuses one with a user name or a strange scheme', () => {
    expect(readProxy('http://proxy.corp.example:8080')).toEqual({ mode: 'fixed', rules: 'http://proxy.corp.example:8080' });
    expect(readProxy('direct')).toEqual({ mode: 'direct' });
    expect(readProxy('http://me:pw@proxy.corp.example:8080')).toBeNull();
    expect(readProxy('ftp://proxy.corp.example:21')).toBeNull();
    expect(readProxy('http://proxy.corp.example:70000')).toBeNull();
    const skips: string[] = [];
    const settings = loadNetworkSettings(dataDir(JSON.stringify({ proxy: 'http://me:pw@p.example:1' })), (r) => skips.push(r));
    expect(skips).toEqual(['bad-proxy']);
    expect(settings.proxy).toEqual({ mode: 'system' });
  });

  it('sends a fixed proxy to the bots session', async () => {
    const settings = loadNetworkSettings(dataDir(JSON.stringify({ proxy: 'socks5://proxy.corp.example:1080' })));
    const { s, calls } = fakeSession();
    await applyNetworkSettings(s, settings);
    expect(calls.proxy).toEqual([{ mode: 'fixed_servers', proxyRules: 'socks5://proxy.corp.example:1080' }]);
  });

  it('trusts a company authority only for its sites; everywhere else Chromium decides', async () => {
    const settings = loadNetworkSettings(dataDir(JSON.stringify({ customCa: [{ fingerprint: FP, sites: ['corp.example'] }] })));
    const { s, calls } = fakeSession();
    await applyNetworkSettings(s, settings);
    const proc = calls.proc;
    if (proc === null || proc === undefined) throw new Error('no verify proc');
    const verdict = (hostname: string, verificationResult: string) => {
      let code = 99;
      proc({ hostname, verificationResult, certificate: { fingerprint: 'leaf', issuerCert: { fingerprint: FP } } }, (c) => {
        code = c;
      });
      return code;
    };
    expect(verdict('wiki.corp.example', 'net::ERR_CERT_AUTHORITY_INVALID')).toBe(0);
    expect(verdict('bank.example', 'net::ERR_CERT_AUTHORITY_INVALID')).toBe(-3);
    expect(verdict('wiki.corp.example', 'net::ERR_CERT_DATE_INVALID')).toBe(-3);
  });
});
