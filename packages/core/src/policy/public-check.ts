/**
 * Public channel check (P12-L9). A step that posts somewhere public is checked for private data
 * before it may run without asking: email addresses, phone numbers, card numbers, bank account
 * numbers, passwords and keys, and ID numbers. Only the kinds found leave this file, never the
 * text that matched. A miss only means the usual rules decide; a false alarm only asks.
 */
import type { PrivateDataKind } from '@majarra/shared';
import type { ApprovalCall } from './approval-policy.js';
import { actionClassFor } from './approval-policy.js';
import { connectorTool } from './connector-policy.js';

/** Most characters read from one step's input; a longer post is checked up to here. */
export const PUBLIC_CHECK_TEXT_MAX = 50_000;
/** Deepest nesting walked in a step's input. */
const DEPTH_MAX = 8;

const CHANNEL_KEYS = new Set(['channel', 'channel_id', 'channelid', 'channel_name', 'channelname', 'conversation', 'room']);
const VISIBILITY_KEYS = new Set(['visibility', 'privacy', 'audience', 'access']);
const PUBLIC_VALUES = new Set(['public', 'everyone', 'anyone', 'world', 'unlisted']);

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/**
 * Whether the call posts somewhere public: a publish step (a post, a tweet, an announcement), a
 * send to a public channel (`#name`, or a Slack id starting with C), or any step whose input says
 * public.
 */
export function isPublicPost(call: ApprovalCall): boolean {
  const action = actionClassFor(call, null);
  if (action?.cls === 'publish') return true;
  if (!connectorTool(call.tool) || !isRecord(call.input)) return false;
  for (const [key, value] of Object.entries(call.input)) {
    const k = key.toLowerCase();
    if (k === 'public' && value === true) return true;
    if (typeof value !== 'string') continue;
    const v = value.trim();
    if (VISIBILITY_KEYS.has(k) && PUBLIC_VALUES.has(v.toLowerCase())) return true;
    if (action?.cls === 'send' && CHANNEL_KEYS.has(k) && (/^#[^\s#]/.test(v) || /^C[A-Z0-9]{6,}$/.test(v))) return true;
  }
  return false;
}

/** Every string in the input, joined, up to PUBLIC_CHECK_TEXT_MAX characters. */
function textOf(input: unknown): string {
  const parts: string[] = [];
  let size = 0;
  const walk = (value: unknown, depth: number) => {
    if (size >= PUBLIC_CHECK_TEXT_MAX || depth > DEPTH_MAX) return;
    if (typeof value === 'string') {
      const part = value.slice(0, PUBLIC_CHECK_TEXT_MAX - size);
      parts.push(part);
      size += part.length + 1;
    } else if (Array.isArray(value)) {
      for (const item of value) walk(item, depth + 1);
    } else if (isRecord(value)) {
      for (const item of Object.values(value)) walk(item, depth + 1);
    }
  };
  walk(input, 0);
  return parts.join('\n');
}

function luhn(digits: string): boolean {
  let sum = 0;
  for (let i = 0; i < digits.length; i++) {
    let d = Number(digits[digits.length - 1 - i]);
    if (i % 2 === 1) {
      d *= 2;
      if (d > 9) d -= 9;
    }
    sum += d;
  }
  return sum % 10 === 0;
}

function ibanValid(raw: string): boolean {
  const iban = raw.replace(/\s+/g, '').toUpperCase();
  if (iban.length < 15 || iban.length > 34) return false;
  const moved = iban.slice(4) + iban.slice(0, 4);
  let rest = 0;
  for (const ch of moved) {
    const n = /[A-Z]/.test(ch) ? ch.charCodeAt(0) - 55 : Number(ch);
    for (const d of String(n)) rest = (rest * 10 + Number(d)) % 97;
  }
  return rest === 1;
}

const EMAIL = /[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}/;
// +966 5x xxx xxxx, 05x xxx xxxx, +1 (555) 123-4567 and the like: a plus or a 0, then 8 to 14 digits.
const PHONE = /(?:^|[^\w+])(?:\+\d[\d\s().-]{7,17}\d|0\d[\d\s().-]{7,13}\d)(?!\w)/;
const CARD_CANDIDATE = /(?<!\d)(?:\d[ -]?){12,18}\d(?!\d)/g;
const IBAN_CANDIDATE = /\b[A-Z]{2}\d{2}(?:[ ]?[A-Z0-9]{4}){2,7}(?:[ ]?[A-Z0-9]{1,4})?\b/g;
const SECRET = [
  /\b(?:sk|pk|rk)[-_](?:live|test|proj|ant)?[-_]?[A-Za-z0-9_-]{16,}/,
  /\bgh[pousr]_[A-Za-z0-9]{30,}/,
  /\bgithub_pat_[A-Za-z0-9_]{30,}/,
  /\bxox[abposr]-[A-Za-z0-9-]{10,}/,
  /\bAKIA[0-9A-Z]{16}\b/,
  /\bAIza[0-9A-Za-z_-]{35}\b/,
  /-----BEGIN [A-Z ]*PRIVATE KEY-----/,
  /\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/,
  /(?:\b(?:password|passwd|pwd|passcode|pin)|كلمة المرور|كلمة السر|الرقم السري)\s*[:=]\s*\S{4,}/i,
];
// A US social security number, or a 10-digit Saudi national ID or iqama number (starts with 1 or 2).
const ID_NUMBER = [/\b\d{3}-\d{2}-\d{4}\b/, /(?<![\d+])[12]\d{9}(?!\d)/];

/** The kinds of private data in a step's input, in PRIVATE_DATA_KINDS order. */
export function findPrivateData(input: unknown): PrivateDataKind[] {
  const text = textOf(input);
  if (text.trim() === '') return [];
  const found = new Set<PrivateDataKind>();
  if (EMAIL.test(text)) found.add('email');
  if ([...text.matchAll(CARD_CANDIDATE)].some((m) => {
    const digits = m[0].replace(/\D/g, '');
    return digits.length >= 13 && digits.length <= 19 && luhn(digits);
  })) {
    found.add('card');
  }
  if ([...text.matchAll(IBAN_CANDIDATE)].some((m) => ibanValid(m[0]))) found.add('iban');
  if (SECRET.some((re) => re.test(text))) found.add('secret');
  if (ID_NUMBER.some((re) => re.test(text))) found.add('id_number');
  if (PHONE.test(text)) found.add('phone');
  const order: readonly PrivateDataKind[] = ['email', 'phone', 'card', 'iban', 'secret', 'id_number'];
  return order.filter((k) => found.has(k));
}

/** The kinds found when the call posts somewhere public; empty otherwise. */
export function publicPostFindings(call: ApprovalCall): PrivateDataKind[] {
  if (call.input === undefined || !isPublicPost(call)) return [];
  return findPrivateData(call.input);
}
