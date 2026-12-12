import { readFileSync } from 'node:fs';
import path from 'node:path';
import {
  cleanCustomCas,
  customCaTrusts,
  setBotNetworkRules,
  type BotNetworkRules,
  type CustomCa,
} from '@majarra/core';

/**
 * P12-E2: the bots' network settings, from `dataDir/network-rules.json`. A person, or their
 * company's IT, drops the file in; Majarra reads it at start. It holds:
 * - `allow` and `deny`: sites the bots may or may not reach (they only narrow the P11-B9 rules)
 * - `proxy`: "system" (the default), "direct", or one proxy as `http://`, `https://` or
 *   `socks5://` host and port, never with a user name or password in it
 * - `customCa`: a company authority's fingerprint and the sites it is trusted for
 * Only the bots' partition uses these; the app's own windows never do. A broken file reads as no
 * rules, so the bots keep the plain P11-B9 limits.
 */
export const NETWORK_RULES_FILE = 'network-rules.json';

export type BotProxy = { readonly mode: 'system' } | { readonly mode: 'direct' } | { readonly mode: 'fixed'; readonly rules: string };

export interface NetworkSettings {
  readonly rules: BotNetworkRules;
  readonly proxy: BotProxy;
  readonly customCa: readonly CustomCa[];
}

const PROXY = /^(http|https|socks5):\/\/([a-z0-9]([a-z0-9.-]{0,251}[a-z0-9])?):(\d{1,5})$/i;

/** A proxy as the file gives it, or null when it is not one Majarra takes. */
export function readProxy(raw: unknown): BotProxy | null {
  if (raw === undefined || raw === 'system') return { mode: 'system' };
  if (raw === 'direct') return { mode: 'direct' };
  if (typeof raw !== 'string') return null;
  const match = PROXY.exec(raw.trim());
  const [, scheme, host, , portText] = match ?? [];
  if (scheme === undefined || host === undefined || portText === undefined) return null;
  const port = Number(portText);
  if (port < 1 || port > 65_535) return null;
  return { mode: 'fixed', rules: `${scheme.toLowerCase()}://${host.toLowerCase()}:${port}` };
}

const strings = (raw: unknown): string[] => (Array.isArray(raw) ? raw.filter((s): s is string => typeof s === 'string') : []);

/** Read the file and set the rules the address checks use. Missing or broken: no rules. */
export function loadNetworkSettings(dataDir: string, onSkip: (why: string) => void = () => {}): NetworkSettings {
  let parsed: Record<string, unknown> = {};
  try {
    const text = readFileSync(path.join(dataDir, NETWORK_RULES_FILE), 'utf8');
    const json = JSON.parse(text) as unknown;
    if (typeof json === 'object' && json !== null && !Array.isArray(json)) parsed = json as Record<string, unknown>;
    else onSkip('not-an-object');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') onSkip('not-json');
  }
  const rules = setBotNetworkRules({ allow: strings(parsed.allow), deny: strings(parsed.deny) });
  let proxy = readProxy(parsed.proxy);
  if (proxy === null) {
    onSkip('bad-proxy');
    proxy = { mode: 'system' };
  }
  return { rules, proxy, customCa: cleanCustomCas(parsed.customCa) };
}

/** The Electron certificate fields this file reads. */
interface CertLike {
  readonly fingerprint: string;
  readonly issuerCert?: CertLike | null;
}

export interface CertRequestLike {
  readonly hostname: string;
  readonly certificate: CertLike;
  readonly verificationResult: string;
}

/** The parts of the bots' Electron session these settings touch. */
export interface NetworkSessionLike {
  setProxy(config: { mode: 'system' | 'direct' | 'fixed_servers'; proxyRules?: string }): Promise<void>;
  setCertificateVerifyProc(proc: ((request: CertRequestLike, callback: (code: number) => void) => void) | null): void;
}

/** Chromium's codes: 0 trust it, -3 keep Chromium's own verdict. */
const TRUST = 0;
const USE_CHROMIUM = -3;
const CHAIN_MAX = 10;

function chainOf(cert: CertLike): string[] {
  const out: string[] = [];
  let at: CertLike | null | undefined = cert;
  while (at !== null && at !== undefined && out.length < CHAIN_MAX) {
    out.push(at.fingerprint);
    at = at.issuerCert;
  }
  return out;
}

/** Point the bots' session at the proxy, and trust a company authority only where it is set. */
export async function applyNetworkSettings(botSession: NetworkSessionLike, settings: NetworkSettings): Promise<void> {
  const { proxy, customCa } = settings;
  await botSession.setProxy(
    proxy.mode === 'fixed' ? { mode: 'fixed_servers', proxyRules: proxy.rules } : { mode: proxy.mode },
  );
  if (customCa.length === 0) {
    botSession.setCertificateVerifyProc(null);
    return;
  }
  botSession.setCertificateVerifyProc((request, callback) => {
    const trusted = customCaTrusts(
      { host: request.hostname, verificationResult: request.verificationResult, chain: chainOf(request.certificate) },
      customCa,
    );
    callback(trusted ? TRUST : USE_CHROMIUM);
  });
}
