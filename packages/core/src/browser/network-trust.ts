import { networkRuleHost } from './address-policy.js';

/**
 * P12-E2: a company's own certificate authority, for networks that look inside https (a company
 * proxy re-signs each site). Majarra trusts that authority only for the sites it is set for, and
 * only when the page's own chain was signed by it: every other site keeps the system's verdict.
 */
export interface CustomCa {
  /** The authority's certificate fingerprint, as Electron gives it: `sha256/` and base64. */
  readonly fingerprint: string;
  /** Sites (and the sites under them) where it is trusted. Never empty: no site, no trust. */
  readonly sites: readonly string[];
}

export const CUSTOM_CA_MAX = 10;
const FINGERPRINT = /^sha256\/[A-Za-z0-9+/]{43}=$/;

/** Clean a list read from a file: bad entries, and authorities with no site, are dropped. */
export function cleanCustomCas(raw: unknown): CustomCa[] {
  if (!Array.isArray(raw)) return [];
  const out: CustomCa[] = [];
  for (const entry of raw) {
    if (typeof entry !== 'object' || entry === null) continue;
    const { fingerprint, sites } = entry as { fingerprint?: unknown; sites?: unknown };
    if (typeof fingerprint !== 'string' || !FINGERPRINT.test(fingerprint) || !Array.isArray(sites)) continue;
    const hosts = [
      ...new Set(sites.map((s) => (typeof s === 'string' ? networkRuleHost(s) : null)).filter((h): h is string => h !== null)),
    ];
    if (hosts.length === 0) continue;
    out.push({ fingerprint, sites: hosts });
    if (out.length === CUSTOM_CA_MAX) break;
  }
  return out;
}

/** The one failure a company authority can mend: the system does not know who signed the chain. */
export const UNKNOWN_AUTHORITY = 'net::ERR_CERT_AUTHORITY_INVALID';

export interface CertCheck {
  readonly host: string;
  /** Chromium's own verdict, e.g. `net::OK` or `net::ERR_CERT_AUTHORITY_INVALID`. */
  readonly verificationResult: string;
  /** Fingerprints of the page's certificate and each issuer above it. */
  readonly chain: readonly string[];
}

/**
 * True only when the system refused the chain for an unknown authority, the site is one this
 * authority is set for, and the authority is in the chain. Any other error (expired, wrong name,
 * revoked) is never mended.
 */
export function customCaTrusts(check: CertCheck, cas: readonly CustomCa[]): boolean {
  if (check.verificationResult !== UNKNOWN_AUTHORITY) return false;
  const host = check.host.toLowerCase().replace(/\.$/, '');
  return cas.some(
    (ca) =>
      ca.sites.some((site) => host === site || host.endsWith(`.${site}`)) && check.chain.includes(ca.fingerprint),
  );
}
