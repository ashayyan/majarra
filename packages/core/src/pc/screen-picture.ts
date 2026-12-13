/**
 * The screenshot fallback for control of the PC (P4-B4): its pure parts.
 *
 * The accessibility tree comes first. A long tree is cut into parts at line ends, and a bot asks
 * for the next part by a handle instead of getting one huge read. A picture of the window is
 * only for a window whose tree is thin, that is, one UI Automation cannot read (a game, a canvas,
 * an app drawn on its own). A window whose title or picture shows a password field, a sign-in or
 * a bank or card page stops for the person: no picture is kept or sent.
 *
 * A picture lives only in memory for the one step: it is never written to disk, never logged,
 * and goes nowhere but the model run that asked for it, in the tool's result.
 */

/** What the driver captured: a PNG of the app's window, and the words read from it. */
export interface PcShot {
  readonly png: Uint8Array;
  /** The picture's size in pixels, at most PC_PICTURE_MAX on its longer side. */
  readonly width: number;
  readonly height: number;
  /** The window's own size, so a point in the picture can be turned into a point in the window. */
  readonly windowWidth: number;
  readonly windowHeight: number;
  /**
   * The words the driver read from the picture (Windows' own text recognition), used only to
   * check for a password field or a bank page and then dropped. Null when they could not be read,
   * and then the picture is not kept: Majarra does not send what it could not check.
   */
  readonly words: string | null;
}

/** A picture as a bot gets it: never the words read from it. */
export interface PcPicture {
  readonly png: Uint8Array;
  readonly width: number;
  readonly height: number;
  readonly windowWidth: number;
  readonly windowHeight: number;
}

/** Longer side of a picture, in pixels, so one picture costs few tokens. */
export const PC_PICTURE_MAX = 1280;

/** Longest part of a tree one look gives. */
export const LOOK_PART_MAX = 4_000;

/** Fewer named controls than this, beside the window's frame, and the tree is thin. */
const THIN_NAMED = 6;

/** Names of the window's own frame, in English and Arabic Windows: they say nothing of the app. */
const FRAME_NAMES = new Set([
  'minimize',
  'maximize',
  'restore',
  'close',
  'system',
  'system menu bar',
  'application',
  'chrome legacy window',
  'تصغير',
  'تكبير',
  'استعادة',
  'استعادة للأسفل',
  'إغلاق',
  'اغلاق',
  'نظام',
  'النظام',
]);

const FRAME_KINDS = /^(title bar|شريط العنوان)$/i;

/**
 * Whether a look found too little to act on: fewer than a handful of named controls beside the
 * window's frame. Only then may a bot ask for a picture.
 */
export function treeIsThin(text: string): boolean {
  const lines = text.split('\n');
  const title = /^Window "([^"]*)"/.exec(lines[0] ?? '')?.[1]?.trim().toLowerCase();
  const named = new Set<string>();
  for (const line of lines) {
    const m = /^\s*- (.*?) "([^"]+)"/.exec(line);
    if (!m?.[1] || !m[2]) continue;
    const kind = m[1].trim();
    const name = m[2].trim().toLowerCase();
    if (name === '' || FRAME_KINDS.test(kind) || FRAME_NAMES.has(name) || name === title) continue;
    named.add(`${kind}\u0000${name}`);
    if (named.size >= THIN_NAMED) return false;
  }
  return true;
}

/** A tree cut into parts at line ends, none longer than `max`; joined they give the whole. */
export function splitLook(text: string, max = LOOK_PART_MAX): string[] {
  if (text.length <= max) return [text];
  const parts: string[] = [];
  let current = '';
  const flush = (): void => {
    if (current !== '') parts.push(current);
    current = '';
  };
  for (const line of text.match(/[^\n]*\n|[^\n]+$/g) ?? []) {
    if (current.length + line.length <= max) {
      current += line;
      continue;
    }
    flush();
    let rest = line;
    while (rest.length > max) {
      parts.push(rest.slice(0, max));
      rest = rest.slice(max);
    }
    current = rest;
  }
  flush();
  return parts;
}

export type SensitiveScreen = 'password' | 'banking';

const PASSWORD_WORDS =
  /\b(password|passwords|passcode|passphrase|pin (?:code|number)|enter (?:your )?pin|sign[- ]?in|log[- ]?in|one[- ]time code|verification code)\b|كلمة المرور|كلمة السر|كلمة مرور|رمز المرور|الرمز السري|رمز التحقق|تسجيل الدخول/i;
const PIN = /\bPIN\b/;
const BANKING_WORDS =
  /\b(bank|banking|iban|swift code|routing number|account number|card number|cvv|cvc|available balance|account balance|credit card|debit card)\b|بنك|مصرف|الرصيد|رقم الحساب|آيبان|ايبان|رقم البطاقة|بطاقة ائتمان|بطاقة الائتمان|الراجحي/i;

/**
 * Whether a window's title, or the words read from its picture, show a password field, a sign-in,
 * or a bank or card page. Either one stops for the person.
 */
export function sensitiveScreen(text: string): SensitiveScreen | null {
  const t = text.normalize('NFKC');
  if (PASSWORD_WORDS.test(t) || PIN.test(t)) return 'password';
  if (BANKING_WORDS.test(t)) return 'banking';
  return null;
}
