import { botAddressProblem } from './address-policy.js';
import { guardedField, type FieldInfo, type GuardedField } from './field-guard.js';
import { keepableText, resumableUrl, RESUME_FIELDS_MAX, type PageResume } from './page-resume.js';
import { looksBlocked } from './site-warnings.js';

/**
 * Majarra's own browser, as the bots see it (P11-B9, R9). The desktop app supplies a driver
 * over a page in the bots' own session partition; this class is the only way a bot reaches it,
 * and it enforces the rules the driver does not know:
 * - every address is checked before it opens (https, public host, no user name);
 * - a password, card or one-time-code field is refused to the bot;
 * - the person can take control for one step; while they hold it, every bot action is refused,
 *   and handing back resumes the bot where it was;
 * - stop ends it for good (the kill switch calls this);
 * - every action is written to the log, never with what was typed.
 */

export interface BrowserDriver {
  open(url: string): Promise<void>;
  /** The page's address right now (after redirects). */
  url(): string;
  /** What the field at this target is, so the guard can check it before anything is typed. */
  field(target: string): Promise<FieldInfo | null>;
  type(target: string, text: string): Promise<void>;
  click(target: string): Promise<void>;
  /** The page's readable text, cut to a size the bot can take. */
  read(): Promise<string>;
  /** Leave the page for a blank one (used when a click or redirect lands somewhere not allowed). */
  leave(): Promise<void>;
  close(): Promise<void>;
}

export type BrowserControl = 'bot' | 'person' | 'stopped';

export type BrowserLogEntry =
  | { readonly kind: 'open'; readonly url: string }
  | { readonly kind: 'click'; readonly target: string }
  | { readonly kind: 'type'; readonly target: string; readonly chars: number }
  | { readonly kind: 'read'; readonly chars: number }
  | { readonly kind: 'refused'; readonly action: string; readonly reason: string }
  | { readonly kind: 'take-control'; readonly step: string }
  | { readonly kind: 'hand-back' }
  | { readonly kind: 'stop' };

export type BrowserRefusal =
  | { readonly reason: 'address'; readonly detail: string }
  | { readonly reason: 'guarded-field'; readonly field: GuardedField }
  | { readonly reason: 'unknown-field' }
  | { readonly reason: 'person-in-control' }
  | { readonly reason: 'stopped' };

export class BrowserRefusedError extends Error {
  readonly refusal: BrowserRefusal;
  constructor(refusal: BrowserRefusal) {
    super(refusalWords(refusal));
    this.name = 'BrowserRefusedError';
    this.refusal = refusal;
  }
}

function refusalWords(r: BrowserRefusal): string {
  switch (r.reason) {
    case 'address':
      return `That address ${r.detail}.`;
    case 'guarded-field':
      return `That is a ${r.field.replace(/-/g, ' ')} field. The person enters it: ask them to take control for this step.`;
    case 'unknown-field':
      return 'No field found there to type into.';
    case 'person-in-control':
      return 'The person has control of the browser right now. Wait until they hand it back.';
    case 'stopped':
      return 'The browser was stopped.';
  }
}

/** An empty page, before anything opens or after leaving one. */
export const BLANK = 'about:blank';

/** The most text one read hands the bot. */
export const BROWSER_READ_MAX = 20_000;

export interface BotBrowserOptions {
  readonly driver: BrowserDriver;
  readonly log?: (entry: BrowserLogEntry) => void;
  /**
   * A page read like a human check or an automation block (P12-D3): its address, so the site can
   * be warned about before the next job. Never the page's text.
   */
  readonly onBlocked?: (url: string) => void;
}

export class BotBrowser {
  readonly #driver: BrowserDriver;
  readonly #log: (entry: BrowserLogEntry) => void;
  readonly #onBlocked: ((url: string) => void) | undefined;
  #control: BrowserControl = 'bot';
  #step: string | null = null;
  /** P12-C4: plain fields the bot typed into on the page open now, for going back after a pause. */
  readonly #typed = new Map<string, string>();

  constructor(options: BotBrowserOptions) {
    this.#driver = options.driver;
    this.#log = options.log ?? (() => undefined);
    this.#onBlocked = options.onBlocked;
  }

  get control(): BrowserControl {
    return this.#control;
  }

  /** The address open now (about:blank before anything opens). */
  get url(): string {
    return this.#driver.url();
  }

  /** The step the person was asked to do, while they hold control. */
  get step(): string | null {
    return this.#step;
  }

  async open(url: string): Promise<void> {
    this.#ready('open');
    const problem = botAddressProblem(url);
    if (problem !== null) this.#refuse('open', { reason: 'address', detail: problem });
    this.#log({ kind: 'open', url: new URL(url).href });
    this.#typed.clear();
    await this.#driver.open(url);
    this.#checkWhereWeLanded('open');
  }

  async click(target: string): Promise<void> {
    this.#ready('click');
    this.#log({ kind: 'click', target });
    const before = this.#driver.url();
    await this.#driver.click(target);
    if (this.#driver.url() !== before) this.#typed.clear();
    this.#checkWhereWeLanded('click');
  }

  async type(target: string, text: string): Promise<void> {
    this.#ready('type');
    const field = await this.#driver.field(target);
    if (field === null) this.#refuse('type', { reason: 'unknown-field' });
    const guarded = guardedField(field);
    if (guarded !== null) this.#refuse('type', { reason: 'guarded-field', field: guarded });
    // Control may have moved while the field was read.
    this.#ready('type');
    this.#log({ kind: 'type', target, chars: text.length });
    await this.#driver.type(target, text);
    this.#typed.delete(target);
    if (keepableText(text) && this.#typed.size < RESUME_FIELDS_MAX) this.#typed.set(target, text);
  }

  /**
   * P12-C4: where to go back to after a pause: the page open now and the plain fields the bot typed
   * on it. Null with no page open.
   */
  snapshot(): PageResume | null {
    let url: string;
    try {
      url = this.#driver.url();
      if (url === BLANK || botAddressProblem(url) !== null) return null;
      url = resumableUrl(url);
    } catch {
      return null;
    }
    return { url, fields: [...this.#typed].map(([target, text]) => ({ target, text })) };
  }

  /**
   * Open the page again and type the kept fields back. Each field is checked again on the live page:
   * one that is now a password, card or code field, or is gone, is left empty and counted.
   */
  async restore(state: PageResume): Promise<{ readonly filled: number; readonly skipped: number }> {
    await this.open(state.url);
    let filled = 0;
    let skipped = 0;
    for (const field of state.fields.slice(0, RESUME_FIELDS_MAX)) {
      if (!keepableText(field.text)) {
        skipped += 1;
        continue;
      }
      try {
        await this.type(field.target, field.text);
        filled += 1;
      } catch (error) {
        if (!(error instanceof BrowserRefusedError)) throw error;
        const reason = error.refusal.reason;
        if (reason !== 'guarded-field' && reason !== 'unknown-field') throw error;
        skipped += 1;
      }
    }
    return { filled, skipped };
  }

  async read(): Promise<string> {
    this.#ready('read');
    const text = (await this.#driver.read()).slice(0, BROWSER_READ_MAX);
    this.#log({ kind: 'read', chars: text.length });
    if (this.#onBlocked && looksBlocked(text)) {
      try {
        this.#onBlocked(this.#driver.url());
      } catch {
        // Learning a site must never break the read.
      }
    }
    return text;
  }

  /** The person takes control for one step; the bot waits until they hand back. */
  takeControl(step: string): void {
    if (this.#control === 'stopped') throw new BrowserRefusedError({ reason: 'stopped' });
    this.#control = 'person';
    this.#step = step;
    this.#log({ kind: 'take-control', step });
  }

  /** The person hands back; the bot resumes on whatever page they left. */
  handBack(): void {
    if (this.#control !== 'person') return;
    this.#control = 'bot';
    this.#step = null;
    this.#log({ kind: 'hand-back' });
  }

  /** Ends the browser for good. Safe to call more than once. */
  async stop(): Promise<void> {
    if (this.#control === 'stopped') return;
    this.#control = 'stopped';
    this.#step = null;
    this.#log({ kind: 'stop' });
    await this.#driver.close();
  }

  #ready(action: string): void {
    if (this.#control === 'stopped') this.#refuse(action, { reason: 'stopped' });
    if (this.#control === 'person') this.#refuse(action, { reason: 'person-in-control' });
  }

  /** A click or a redirect can land anywhere; leave at once if it is somewhere the bot may not be. */
  #checkWhereWeLanded(action: string): void {
    const here = this.#driver.url();
    if (here === BLANK) return;
    const problem = botAddressProblem(here);
    if (problem === null) return;
    void this.#driver.leave().catch(() => undefined);
    this.#refuse(action, { reason: 'address', detail: problem });
  }

  #refuse(action: string, refusal: BrowserRefusal): never {
    this.#log({ kind: 'refused', action, reason: refusal.reason });
    throw new BrowserRefusedError(refusal);
  }
}
