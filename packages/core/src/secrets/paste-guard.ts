import type { PastedSecretKind } from '@majarra/shared';
import { BEARER, CONNECTION, isPlaceholder, namedSecrets, TOKEN_RULES } from './redact.js';

/** Finds a key the person pasted into their own words, before the words go to a model. */

export interface PastedSecret {
  readonly start: number;
  readonly end: number;
  readonly kind: PastedSecretKind;
}

/** Token shapes that are not a key for an API. */
const OTHER_KINDS: Readonly<Record<string, PastedSecretKind>> = {
  'private-key': 'private_key',
  'github-token': 'access_token',
  'slack-token': 'access_token',
  'gitlab-token': 'access_token',
  'hugging-face-token': 'access_token',
  'npm-token': 'access_token',
  'telegram-token': 'access_token',
  jwt: 'access_token',
};
/** What a name says its value is. A password has no shape to tell it from a word, so it is not held. */
const NAMED_KINDS: Readonly<Record<string, PastedSecretKind>> = { 'api-key': 'api_key', secret: 'api_key', token: 'access_token', credential: 'access_token' };

const KEY_LINE = /[A-Za-z0-9+/=]{40}/;
const LONG_VALUE = /^(?=[^0-9]*[0-9])(?=[^A-Za-z]*[A-Za-z])[A-Za-z0-9_+/=-]{16,}$/;
const HASH = /^(?:sha\d+[-:])?(?:[0-9a-f]{32}|[0-9a-f]{40}|[0-9a-f]{64})$/i;
const UUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const EXAMPLE_PASSWORD = /^(?:password|passwd|pass|pwd|secret|x+|\.+)$/i;

/** Every secret in `text`, in order, and none inside another. */
export function findPastedSecrets(text: string): PastedSecret[] {
  const found: PastedSecret[] = [];
  for (const [shape, re] of TOKEN_RULES) {
    for (const m of text.matchAll(re)) {
      // The words around a key are not one.
      if (shape === 'private-key' && !KEY_LINE.test(m[0])) continue;
      found.push({ start: m.index, end: m.index + m[0].length, kind: OTHER_KINDS[shape] ?? 'api_key' });
    }
  }
  for (const m of text.matchAll(BEARER)) {
    const [whole, , token = ''] = m;
    if (/[0-9]/.test(token)) found.push({ start: m.index + whole.length - token.length, end: m.index + whole.length, kind: 'access_token' });
  }
  for (const m of text.matchAll(CONNECTION)) {
    const [whole, , password = ''] = m;
    if (!isPlaceholder(password) && !EXAMPLE_PASSWORD.test(password)) found.push({ start: m.index, end: m.index + whole.length, kind: 'connection_string' });
  }
  for (const { kind: name, start, end } of namedSecrets(text)) {
    const kind = NAMED_KINDS[name];
    const value = text.slice(start, end);
    if (kind === undefined || !LONG_VALUE.test(value) || UUID.test(value) || (kind === 'access_token' && HASH.test(value))) continue;
    found.push({ start, end, kind });
  }
  let last = 0;
  return found
    .toSorted((a, b) => a.start - b.start || b.end - a.end)
    .filter(({ start, end }) => {
      const apart = start >= last;
      if (apart) last = end;
      return apart;
    });
}

/** The words with "[key]" where each secret stood, for a name or a line the words are shown under. */
export function withoutPastedSecrets(text: string): string {
  return findPastedSecrets(text).reduceRight((words, { start, end }) => `${words.slice(0, start)}[key]${words.slice(end)}`, text);
}
