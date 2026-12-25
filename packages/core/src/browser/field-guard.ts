/**
 * Which page fields a bot may never type into (P11-B9, R9). A password, a card number, its
 * security code or expiry, and a one-time sign-in code are the person's to enter: the bot hands
 * that step back with take-control instead. The check reads the field's own attributes, so a
 * page cannot hide a card box behind a friendly label alone.
 */

import type { OtherLine } from '../policy/page-total.js';

/** What the browser reports about a field before the bot types into it. */
export interface FieldInfo {
  readonly tag?: string;
  readonly type?: string;
  readonly autocomplete?: string;
  readonly name?: string;
  readonly id?: string;
  readonly label?: string;
  readonly placeholder?: string;
  readonly inputMode?: string;
}

/** What the page says about an element before the bot clicks it. `link` leads somewhere, `choice` ticks or picks something. */
export interface ButtonInfo {
  /** Its visible words, or the name it has for people who cannot see it. */
  readonly label: string;
  readonly type: string;
  /** Where its form is sent to, and how; both empty when it sends none. */
  readonly action: string;
  readonly method: string;
  /** Its form asks for a card. */
  readonly card: boolean;
  /** The lines of the page that name a total (policy/page-total.ts pageMoney). Null or absent: they cannot be read. */
  readonly totals?: readonly string[] | null;
  /** The other lines of the page that say something about money. */
  readonly others?: readonly OtherLine[];
  /** A part of the page that a person sees cannot be read: a frame of another site, or a drawing. */
  readonly unread?: boolean;
  /** What the whole text of the page comes to, when it is too much to be read or names no total: an answer about it holds only while it is the same. */
  readonly digest?: string;
  /** Where a plain link leads to, one with no form and no script of its own on it. */
  readonly href?: string;
  /** The address of the page it stands on, from the browser and never from the page. */
  readonly page?: string;
}

export type GuardedField = 'password' | 'card-number' | 'card-code' | 'card-expiry' | 'one-time-code';

const AUTOCOMPLETE: ReadonlyArray<readonly [RegExp, GuardedField]> = [
  [/\b(current|new)-password\b/, 'password'],
  [/\bcc-number\b/, 'card-number'],
  [/\bcc-csc\b/, 'card-code'],
  [/\bcc-exp(-month|-year)?\b/, 'card-expiry'],
  [/\bone-time-code\b/, 'one-time-code'],
];

/** Words in a name, id, label or placeholder, English and Arabic. Order matters: most specific first. */
const WORDS: ReadonlyArray<readonly [RegExp, GuardedField]> = [
  [/\b(cvv2?|cvc2?|csc|cid|security[\s_-]?code|card[\s_-]?code)\b|رمز الأمان|الرمز السري للبطاقة/i, 'card-code'],
  [/\b(card|cc|credit|debit)[\s_-]?(number|num|no)\b|\bcardnumber\b|\bpan\b|رقم البطاقة/i, 'card-number'],
  [/\b(exp(iry|iration)?|valid[\s_-]?thru)([\s_-]?(date|month|year|mm|yy))?\b|تاريخ الانتهاء/i, 'card-expiry'],
  [/\b(otp|one[\s_-]?time|verification[\s_-]?code|2fa|mfa|totp)\b|رمز التحقق/i, 'one-time-code'],
  [/\b(pass(word|wd|code)?|pin)\b|كلمة (السر|المرور)/i, 'password'],
];

/**
 * The kind of guarded field this is, or null when a bot may type into it.
 * A field the bot cannot read at all is not guessed at: the caller passes what it has.
 */
export function guardedField(field: FieldInfo): GuardedField | null {
  const type = (field.type ?? '').toLowerCase();
  if (type === 'password') return 'password';
  const auto = (field.autocomplete ?? '').toLowerCase();
  for (const [re, kind] of AUTOCOMPLETE) if (re.test(auto)) return kind;
  const words = [field.name, field.id, field.label, field.placeholder]
    .filter((w): w is string => typeof w === 'string' && w !== '')
    .map((w) => w.replace(/([a-z])([A-Z])/g, '$1 $2'))
    .join(' ');
  if (words === '') return null;
  for (const [re, kind] of WORDS) if (re.test(words)) return kind;
  return null;
}

/** True when a bot may type into this field. */
export function botMayType(field: FieldInfo): boolean {
  return guardedField(field) === null;
}
