import { findPrivateData } from '../policy/public-check.js';

/**
 * P12-C4: going back to a page after a pause. What is kept is the page's address, with any part of
 * it that looks like a sign-in token or code taken out, and the text a bot typed into plain fields
 * on that page. A password, card, security code, expiry or one-time-code field is never typed by a
 * bot (field-guard), so never kept; text that looks like a card or account number, a key or an id
 * number is not kept either, even from a plain field. Kept in memory only.
 */

export interface PageResumeField {
  readonly target: string;
  readonly text: string;
}

export interface PageResume {
  readonly url: string;
  readonly fields: readonly PageResumeField[];
}

export const RESUME_FIELDS_MAX = 30;
export const RESUME_TEXT_MAX = 2_000;

/** Query keys that can carry a sign-in or a secret. */
const SECRET_PARAM = /token|code|key|secret|session|sid|auth|sig|password|passwd|pass|otp|nonce|state|ticket|jwt|credential/i;

/** The address to go back to: no fragment, no query part that looks secret. */
export function resumableUrl(url: string): string {
  const parsed = new URL(url);
  parsed.hash = '';
  for (const name of [...new Set(parsed.searchParams.keys())]) {
    if (SECRET_PARAM.test(name)) parsed.searchParams.delete(name);
  }
  return parsed.href;
}

const NEVER_KEPT = new Set(['card', 'iban', 'secret', 'id_number']);

/** True when this text typed into a plain field may be kept for going back. */
export function keepableText(text: string): boolean {
  if (text.length > RESUME_TEXT_MAX) return false;
  return !findPrivateData(text).some((kind) => NEVER_KEPT.has(kind));
}
