/**
 * P12-S1: record a workflow. While the person does a task once, the bots' browser page and the PC
 * (through UI Automation) report what they did: pages opened, clicks, text typed, choices picked
 * and named keys. The recorder keeps a short, clean list of steps that P12-S2 can turn into a
 * draft skill.
 *
 * What is never kept:
 * - what was typed into a password, card number, card code, card expiry or one-time code field
 *   (the step stays, marked secret, with no text);
 * - text that looks like a card number, wherever it was typed;
 * - single key presses, so a password typed one key at a time is not spelled out;
 * - anything done in an app that stays closed to bots (password managers, banking apps, the
 *   system's security settings): the event is dropped whole;
 * - an address's query and fragment, which often carry sign-in tokens;
 * - a window's title (only the program's name is kept).
 */
import { guardedField, type FieldInfo, type GuardedField } from '../browser/field-guard.js';
import { closedApp, type PcApp } from '../pc/pc-control.js';

export const RECORDING_STEPS_MAX = 500;
export const RECORDING_TEXT_MAX = 500;
export const RECORDING_NAME_MAX = 120;
export const RECORDING_KEY_MAX = 32;

export const RECORDED_ACTIONS = ['open', 'click', 'type', 'select', 'key'] as const;
export type RecordedAction = (typeof RECORDED_ACTIONS)[number];
export type RecordedSource = 'browser' | 'pc';

/** What the page or the PC reports about one thing the person did. */
export interface RawRecordedEvent {
  readonly source: RecordedSource;
  readonly action: RecordedAction;
  /** Browser: the page's address. */
  readonly url?: string;
  /** PC: the app in front. */
  readonly app?: PcApp;
  /** The element: its role and visible name, and for a field what the guard reads. */
  readonly target?: FieldInfo & { readonly role?: string; readonly text?: string };
  /** What was typed or picked. Never read by the page script from a guarded field. */
  readonly value?: string;
  /** A named key, such as Enter or Tab. */
  readonly key?: string;
}

export interface RecordedTarget {
  readonly role: string | null;
  readonly name: string | null;
}

export interface RecordedStep {
  readonly source: RecordedSource;
  readonly action: RecordedAction;
  /** Browser: origin and path. PC: the program's name, such as `excel`. */
  readonly where: string;
  readonly target: RecordedTarget | null;
  /** What was typed or picked; null when nothing or when it was secret. */
  readonly text: string | null;
  /** The kind of secret field, when the text was left out. */
  readonly secret: GuardedField | null;
  readonly key: string | null;
}

export type RecordOutcome = 'kept' | 'secret' | 'closed_app' | 'bad_event' | 'full' | 'not_recording';

export interface Recording {
  readonly steps: readonly RecordedStep[];
  /** Events left out, by reason. Counts only. */
  readonly dropped: { readonly closedApp: number; readonly bad: number; readonly full: number };
}

const clean = (text: string, max: number): string => {
  const line = text
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2066-\u2069]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return line.length > max ? line.slice(0, max) : line;
};

/** Origin and path of an http(s) address, or null for any other address. */
export function recordedAddress(url: string): string | null {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return null;
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return null;
  if (parsed.username !== '' || parsed.password !== '') return null;
  return `${parsed.origin}${parsed.pathname}`;
}

const programOf = (exe: string): string =>
  exe
    .trim()
    .toLowerCase()
    .replace(/^.*[\\/]/, '')
    .replace(/\.(exe|msc|cpl)$/, '');

/** True for 13 to 19 digits (spaces or dashes allowed) that pass the Luhn check: a card number. */
export function looksLikeCardNumber(text: string): boolean {
  const digits = text.replace(/[\s-]/g, '');
  if (!/^\d{13,19}$/.test(digits)) return false;
  let sum = 0;
  for (let i = 0; i < digits.length; i += 1) {
    let d = Number(digits[digits.length - 1 - i]);
    if (i % 2 === 1) {
      d *= 2;
      if (d > 9) d -= 9;
    }
    sum += d;
  }
  return sum % 10 === 0;
}

/** A key worth keeping: a named key (Enter, Tab, Ctrl+S), never a single character. */
function namedKey(key: string | undefined): string | null {
  if (key === undefined) return null;
  const k = key.trim();
  if (k.length < 2 || k.length > RECORDING_KEY_MAX || !/^[A-Za-z0-9+]+$/.test(k)) return null;
  // A lone letter or digit with Shift is still a character.
  if (/^shift\+[a-z0-9]$/i.test(k)) return null;
  return k;
}

function targetOf(event: RawRecordedEvent): RecordedTarget | null {
  const t = event.target;
  if (!t) return null;
  const role = typeof t.role === 'string' && t.role.trim() !== '' ? clean(t.role, 40) : null;
  const raw = t.label ?? t.text ?? t.placeholder ?? t.name;
  const name = typeof raw === 'string' && raw.trim() !== '' ? clean(raw, RECORDING_NAME_MAX) : null;
  return role === null && name === null ? null : { role, name };
}

export class WorkflowRecorder {
  #on = false;
  #steps: RecordedStep[] = [];
  #dropped = { closedApp: 0, bad: 0, full: 0 };

  get recording(): boolean {
    return this.#on;
  }

  /** Start a fresh recording; anything kept before is forgotten. */
  start(): void {
    this.#on = true;
    this.#steps = [];
    this.#dropped = { closedApp: 0, bad: 0, full: 0 };
  }

  /** Take one event. The raw value is read here once and never kept when it is secret. */
  add(event: RawRecordedEvent): RecordOutcome {
    if (!this.#on) return 'not_recording';
    if (!RECORDED_ACTIONS.includes(event.action) || (event.source !== 'browser' && event.source !== 'pc')) {
      this.#dropped.bad += 1;
      return 'bad_event';
    }
    let where: string | null;
    if (event.source === 'browser') {
      where = typeof event.url === 'string' ? recordedAddress(event.url) : null;
    } else {
      if (!event.app || typeof event.app.exe !== 'string' || typeof event.app.title !== 'string') where = null;
      else if (closedApp(event.app) !== null) {
        this.#dropped.closedApp += 1;
        return 'closed_app';
      } else where = programOf(event.app.exe) || null;
    }
    if (where === null) {
      this.#dropped.bad += 1;
      return 'bad_event';
    }
    const target = targetOf(event);
    let text: string | null = null;
    let secret: GuardedField | null = null;
    let key: string | null = null;
    if (event.action === 'type' || event.action === 'select') {
      secret = event.target ? guardedField(event.target) : null;
      if (secret === null && typeof event.value === 'string') {
        if (looksLikeCardNumber(event.value)) secret = 'card-number';
        else text = clean(event.value, RECORDING_TEXT_MAX);
      }
    } else if (event.action === 'key') {
      key = namedKey(event.key);
      if (key === null) {
        this.#dropped.bad += 1;
        return 'bad_event';
      }
    }
    const step: RecordedStep = { source: event.source, action: event.action, where, target, text, secret, key };
    // Typing into the same field again replaces the step: the last text is what was meant.
    const last = this.#steps.at(-1);
    if (
      last &&
      step.action === 'type' &&
      last.action === 'type' &&
      last.where === step.where &&
      last.target?.name === step.target?.name &&
      last.target?.role === step.target?.role
    ) {
      this.#steps[this.#steps.length - 1] = step;
      return secret === null ? 'kept' : 'secret';
    }
    // Opening the same page twice in a row is one step.
    if (last && step.action === 'open' && last.action === 'open' && last.where === step.where) return 'kept';
    if (this.#steps.length >= RECORDING_STEPS_MAX) {
      this.#dropped.full += 1;
      return 'full';
    }
    this.#steps.push(step);
    return secret === null ? 'kept' : 'secret';
  }

  /** Stop and hand back what was kept. */
  stop(): Recording {
    this.#on = false;
    return { steps: [...this.#steps], dropped: { ...this.#dropped } };
  }
}

/**
 * The script the bots' page runs in its own isolated world while recording. It never reads the
 * value of a password field or of a field whose autocomplete names a password, card or one-time
 * code; the recorder checks every field again with the full guard.
 */
export const RECORDER_PAGE_SCRIPT = `(() => {
  if (globalThis.__majarraRecording) return true;
  const out = [];
  globalThis.__majarraRecording = out;
  const SECRET_AUTO = /(current|new)-password|cc-number|cc-csc|cc-exp|one-time-code/i;
  const MAX = 200;
  const str = (v, n) => (typeof v === 'string' ? v.slice(0, n) : undefined);
  const labelOf = (el) => {
    if (el.labels && el.labels[0]) return el.labels[0].textContent;
    return el.getAttribute('aria-label') || undefined;
  };
  const describe = (el) => ({
    tag: el.tagName ? el.tagName.toLowerCase() : undefined,
    type: str(el.getAttribute && el.getAttribute('type'), 40),
    autocomplete: str(el.getAttribute && el.getAttribute('autocomplete'), 80),
    name: str(el.getAttribute && el.getAttribute('name'), 120),
    id: str(el.id, 120),
    label: str(labelOf(el), 120),
    placeholder: str(el.getAttribute && el.getAttribute('placeholder'), 120),
    role: str((el.getAttribute && el.getAttribute('role')) || (el.tagName ? el.tagName.toLowerCase() : ''), 40),
    text: el.tagName && /^(button|a)$/i.test(el.tagName) ? str((el.textContent || '').trim(), 120) : undefined,
  });
  const secret = (el) =>
    (el.getAttribute && (el.getAttribute('type') || '').toLowerCase() === 'password') ||
    SECRET_AUTO.test((el.getAttribute && el.getAttribute('autocomplete')) || '');
  const push = (e) => { if (globalThis.__majarraRecording === out && out.length < MAX) out.push(Object.assign({ source: 'browser', url: location.href }, e)); };
  document.addEventListener('click', (ev) => {
    const el = ev.target && ev.target.closest ? ev.target.closest('button, a, [role], input, select, textarea, label') : null;
    if (el) push({ action: 'click', target: describe(el) });
  }, true);
  document.addEventListener('change', (ev) => {
    const el = ev.target;
    if (!el || !el.tagName) return;
    const tag = el.tagName.toLowerCase();
    if (tag !== 'input' && tag !== 'select' && tag !== 'textarea') return;
    const type = (el.getAttribute('type') || '').toLowerCase();
    if (type === 'checkbox' || type === 'radio') { push({ action: 'click', target: describe(el) }); return; }
    const e = { action: tag === 'select' ? 'select' : 'type', target: describe(el) };
    if (!secret(el)) e.value = str(el.value, 500);
    push(e);
  }, true);
  document.addEventListener('keydown', (ev) => {
    if (ev.key === 'Enter' || ev.key === 'Tab' || ev.key === 'Escape') push({ action: 'key', key: ev.key });
  }, true);
  return true;
})()`;

/** Takes what the page script holds and empties it. */
export const RECORDER_DRAIN_SCRIPT = `(() => {
  const out = globalThis.__majarraRecording;
  if (!Array.isArray(out)) return [];
  return out.splice(0, out.length);
})()`;

/** Stops the page script from keeping more. */
export const RECORDER_STOP_SCRIPT = `(() => { const out = globalThis.__majarraRecording; if (Array.isArray(out)) out.length = 0; globalThis.__majarraRecording = undefined; return true; })()`;
