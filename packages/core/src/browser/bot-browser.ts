import { leadsTo } from '../policy/god-browser.js';
import { BROWSER_TABS_MAX } from '@majarra/shared';
import { botAddressProblem } from './address-policy.js';
import { guardedField, type ButtonInfo, type FieldInfo, type GuardedField } from './field-guard.js';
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
 * - a bot keeps at most BROWSER_TABS_MAX tabs, and opens a new one only at an allowed address;
 * - handing back tells the bot, once, what the person changed (the page and its title);
 * - every action is written to the log, never with what was typed.
 */

export interface BrowserDriver {
  open(url: string): Promise<void>;
  /** The page's address right now (after redirects). */
  url(): string;
  /** What the field at this target is, so the guard can check it before anything is typed. */
  field(target: string): Promise<FieldInfo | null>;
  type(target: string, text: string): Promise<void>;
  /** What the element a click at this target would press says and does; null when there is none. */
  button?(target: string): Promise<ButtonInfo | null>;
  click(target: string): Promise<void>;
  /** Clicks only while `same` holds for what stands there now, with nothing between the look and the press. False: it did not. */
  clickIf?(target: string, same: (now: ButtonInfo | null) => boolean): Promise<boolean>;
  /** The page's readable text, cut to a size the bot can take. */
  read(): Promise<string>;
  /** Leave the page for a blank one (used when a click or redirect lands somewhere not allowed). */
  leave(): Promise<void>;
  close(): Promise<void>;
  /** The open page's title, when the driver knows it. */
  title?(): string;
  /** The driver's tabs, when it has more than one page. */
  readonly tabs?: BrowserTabsDriver;
}

/** One tab as the bot sees it. */
export interface BrowserTab {
  readonly id: number;
  readonly url: string;
  readonly title: string;
  readonly active: boolean;
}

/** Tabs over a driver: the driver's other calls always act on the active tab. */
export interface BrowserTabsDriver {
  list(): readonly BrowserTab[];
  /** Open a new tab at this address and make it the active one. */
  open(url: string): Promise<void>;
  /** Make this tab the active one; false when there is no such tab. */
  activate(id: number): boolean;
  /** Close this tab; false when there is no such tab. */
  close(id: number): Promise<boolean>;
}

export { BROWSER_TABS_MAX };

export type BrowserControl = 'bot' | 'person' | 'stopped';

export type BrowserLogEntry =
  | { readonly kind: 'open'; readonly url: string }
  | { readonly kind: 'click'; readonly target: string }
  | { readonly kind: 'type'; readonly target: string; readonly chars: number }
  | { readonly kind: 'read'; readonly chars: number }
  | { readonly kind: 'new-tab'; readonly url: string }
  | { readonly kind: 'switch-tab' }
  | { readonly kind: 'close-tab' }
  | { readonly kind: 'refused'; readonly action: string; readonly reason: string }
  | { readonly kind: 'take-control'; readonly step: string }
  | { readonly kind: 'hand-back' }
  | { readonly kind: 'stop' };

export type BrowserRefusal =
  | { readonly reason: 'address'; readonly detail: string }
  | { readonly reason: 'guarded-field'; readonly field: GuardedField }
  | { readonly reason: 'unknown-field' }
  | { readonly reason: 'changed' }
  | { readonly reason: 'tab-limit' }
  | { readonly reason: 'unknown-tab' }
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
    case 'changed':
      return 'The page changed since this step was checked, so nothing was clicked. Read the page and try again.';
    case 'tab-limit':
      return `Your browser already has ${BROWSER_TABS_MAX} tabs open. Close one first.`;
    case 'unknown-tab':
      return 'There is no tab with that number. Call tabs to see them.';
    case 'person-in-control':
      return 'The person has control of your browser right now, so nothing was done. Wait until they hand it back, then check where you are.';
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
  /** What stood at a target when a click on it was judged. */
  readonly #judged = new Map<string, string>();
  /** The page when the person took control, to tell the bot what changed when they hand back. */
  #before: { readonly url: string; readonly title: string } | null = null;
  /** What changed while the person had control, told to the bot once. */
  #handBackNote: string | null = null;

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

  /** The open page's title ('' when the driver does not know it). */
  get title(): string {
    return this.#title();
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

  /** What a click at this target would press, for who judges that click. The click then goes only to the same thing on the same page. */
  async button(target: string): Promise<ButtonInfo | null> {
    const found = this.#control === 'bot' ? ((await this.#driver.button?.(target)) ?? null) : null;
    if (found === null) this.#judged.delete(target);
    else this.#judged.set(target, this.#exactly(found));
    return found === null ? null : { ...found, page: this.#driver.url() };
  }

  #exactly(button: ButtonInfo | null): string {
    return JSON.stringify([this.#driver.url(), button]);
  }

  async click(target: string): Promise<void> {
    this.#ready('click');
    const judged = this.#judged.get(target);
    this.#judged.clear();
    const before = this.#driver.url();
    const now = judged === undefined ? null : ((await this.#driver.button?.(target)) ?? null);
    const address = now === null ? null : leadsTo({ ...now, page: before });
    if (address !== null) {
      // A link that was judged by where it leads is opened: a script on it never hears a press.
      if (judged !== this.#exactly(now)) this.#refuse('click', { reason: 'changed' });
      await this.open(address);
      return;
    }
    if (judged === undefined || !this.#driver.clickIf) {
      if (judged !== undefined && judged !== this.#exactly((await this.#driver.button?.(target)) ?? null)) this.#refuse('click', { reason: 'changed' });
      // Control may have moved while the button was read.
      this.#ready('click');
      this.#log({ kind: 'click', target });
      await this.#driver.click(target);
    } else {
      // The page is held against what was judged and pressed in one step, so nothing can change in between.
      const pressed = await this.#driver.clickIf(target, (now) => {
        this.#ready('click');
        return judged === this.#exactly(now);
      });
      if (!pressed) this.#refuse('click', { reason: 'changed' });
      this.#log({ kind: 'click', target });
    }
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

  /** The bot's tabs. A driver with no tabs has one: the page open now. */
  tabs(): readonly BrowserTab[] {
    this.#ready('tabs');
    const tabs = this.#driver.tabs;
    if (tabs !== undefined) return tabs.list();
    return [{ id: 1, url: this.#driver.url(), title: this.#title(), active: true }];
  }

  /** Open an address in a new tab, which becomes the one the bot acts on. */
  async newTab(url: string): Promise<void> {
    this.#ready('new-tab');
    const tabs = this.#driver.tabs;
    if (tabs === undefined) return this.open(url);
    const problem = botAddressProblem(url);
    if (problem !== null) this.#refuse('new-tab', { reason: 'address', detail: problem });
    if (tabs.list().length >= BROWSER_TABS_MAX) this.#refuse('new-tab', { reason: 'tab-limit' });
    this.#log({ kind: 'new-tab', url: new URL(url).href });
    this.#typed.clear();
    await tabs.open(url);
    this.#checkWhereWeLanded('new-tab');
  }

  /** Act on another tab from now on. */
  switchTab(id: number): void {
    this.#ready('switch-tab');
    if (this.#driver.tabs?.activate(id) !== true) this.#refuse('switch-tab', { reason: 'unknown-tab' });
    this.#log({ kind: 'switch-tab' });
    this.#typed.clear();
  }

  /** Close one tab; another becomes the active one. */
  async closeTab(id: number): Promise<void> {
    this.#ready('close-tab');
    const tabs = this.#driver.tabs;
    if (tabs === undefined || !tabs.list().some((t) => t.id === id)) this.#refuse('close-tab', { reason: 'unknown-tab' });
    this.#log({ kind: 'close-tab' });
    if (tabs.list().find((t) => t.id === id)?.active === true) this.#typed.clear();
    await tabs.close(id);
  }

  /** What the person changed while they had control, handed over once after they hand back. */
  takeHandBackNote(): string | null {
    const note = this.#handBackNote;
    this.#handBackNote = null;
    return note;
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
    if (this.#control === 'bot') {
      this.#before = this.#here();
      this.#handBackNote = null;
    }
    this.#control = 'person';
    this.#step = step;
    this.#log({ kind: 'take-control', step });
  }

  /** The person hands back; the bot resumes on whatever page they left. */
  handBack(): void {
    if (this.#control !== 'person') return;
    this.#control = 'bot';
    this.#step = null;
    this.#handBackNote = this.#changes(this.#before, this.#here());
    this.#before = null;
    // The person may have typed anything: what the bot typed is no longer what the page holds.
    this.#typed.clear();
    this.#log({ kind: 'hand-back' });
  }

  #title(): string {
    try {
      return this.#driver.title?.() ?? '';
    } catch {
      return '';
    }
  }

  #here(): { readonly url: string; readonly title: string } {
    let url = BLANK;
    try {
      url = this.#driver.url();
    } catch {
      // A closed page reads as blank.
    }
    return { url, title: this.#title().slice(0, 300) };
  }

  /** The words the bot gets after a hand-back. */
  #changes(before: { readonly url: string; readonly title: string } | null, now: { readonly url: string; readonly title: string }): string {
    const titled = now.title === '' ? '' : ` (titled "${now.title}")`;
    const where = now.url === BLANK ? 'No page is open now.' : `The page open now is ${now.url}${titled}.`;
    if (before !== null && before.url === now.url && before.title === now.title) {
      return `The person handed control back on the same page. ${where} They may have typed or clicked on it, so read it again before you go on.`;
    }
    const from = before === null || before.url === BLANK ? '' : ` from ${before.url}`;
    return `The person handed control back. While they had it the page changed${from}. ${where} Read it again before you go on.`;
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
