import type { WebPreferences } from 'electron';
import { BLANK, BOT_PARTITION, PAGE_TEXT_MAX, botAddressProblem, isBotPartition, totalLines, type BrowserDriver, type ButtonInfo, type FieldInfo } from '@majarra/core';

/**
 * The desktop side of Majarra's own browser (P11-B9). Pages the bots open live in their own
 * session partition, so they share no cookies or storage with the app or the person's browser.
 * The session refuses every permission and download, every request leaves only for a public https
 * address, no page opens a window, and nothing from the page reaches main except through the
 * driver below, which runs its reads in an isolated world.
 */

/**
 * A page for the bots: no preload, no Node, sandboxed, in the shared bots' partition. A bot's own
 * browser takes these with its own partition (botViewPreferences).
 */
export const BOT_VIEW_PREFERENCES: Readonly<WebPreferences> = Object.freeze({
  partition: BOT_PARTITION,
  sandbox: true,
  contextIsolation: true,
  nodeIntegration: false,
  nodeIntegrationInWorker: false,
  nodeIntegrationInSubFrames: false,
  webSecurity: true,
  allowRunningInsecureContent: false,
  webviewTag: false,
  experimentalFeatures: false,
  navigateOnDragDrop: false,
  spellcheck: false,
  safeDialogs: true,
  disableDialogs: true,
  autoplayPolicy: 'document-user-activation-required',
});

/** The same rules in one bot's own partition (botPartition in core); nothing else changes. */
export function botViewPreferences(partition: string): WebPreferences {
  if (!isBotPartition(partition)) throw new Error('Not a bot partition.');
  return { ...BOT_VIEW_PREFERENCES, partition };
}

/** Schemes a page may load without leaving the machine. */
const LOCAL_SCHEMES: ReadonlySet<string> = new Set(['data:', 'blob:', 'about:']);

/** True when a request from a bot page may go out. */
export function botRequestAllowed(url: string): boolean {
  let scheme: string;
  try {
    scheme = new URL(url).protocol;
  } catch {
    return false;
  }
  if (LOCAL_SCHEMES.has(scheme)) return true;
  // Pages use secure websockets too; the host rules are the same.
  const asHttps = scheme === 'wss:' ? `https:${url.slice('wss:'.length)}` : url;
  return botAddressProblem(asHttps) === null;
}

/** The parts of an Electron session this file touches, so tests can pass a fake. */
export interface BotSessionLike {
  setPermissionRequestHandler(handler: (wc: unknown, permission: string, callback: (ok: boolean) => void) => void): void;
  setPermissionCheckHandler(handler: () => boolean): void;
  on(event: 'will-download', listener: (event: { preventDefault(): void }, item: { cancel(): void }) => void): void;
  webRequest: {
    onBeforeRequest(
      filter: { urls: string[] },
      listener: (details: { url: string }, callback: (response: { cancel: boolean }) => void) => void,
    ): void;
  };
}

export function hardenBotSession(s: BotSessionLike): void {
  s.setPermissionRequestHandler((_wc, _permission, callback) => callback(false));
  s.setPermissionCheckHandler(() => false);
  s.on('will-download', (event, item) => {
    event.preventDefault();
    item.cancel();
  });
  s.webRequest.onBeforeRequest({ urls: ['<all_urls>'] }, (details, callback) =>
    callback({ cancel: !botRequestAllowed(details.url) }),
  );
}

/** The parts of a WebContents the bots' page uses. */
export interface BotContentsLike {
  on(
    event: 'will-navigate' | 'will-redirect' | 'will-frame-navigate',
    listener: (event: { preventDefault(): void; url?: string }, url?: string) => void,
  ): void;
  setWindowOpenHandler(handler: (details: { url: string }) => { action: 'deny' }): void;
  loadURL(url: string): Promise<void>;
  getURL(): string;
  executeJavaScriptInIsolatedWorld(worldId: number, scripts: { code: string }[]): Promise<unknown>;
  insertText(text: string): Promise<void>;
  close(): void;
  isDestroyed(): boolean;
  /** The page's title, for the tab strip and the hand-back note. */
  getTitle?(): string;
  /** Back and forward, for the person while they hold control. */
  readonly navigationHistory?: { canGoBack(): boolean; canGoForward(): boolean; goBack(): void; goForward(): void };
  reload?(): void;
  /** Paste the person's clipboard where the page's focus is, as Ctrl+V would. */
  paste?(): void;
}

/** Navigation rules for a bot page: only allowed addresses, no new windows. */
export function guardBotContents(contents: BotContentsLike): void {
  const check = (event: { preventDefault(): void; url?: string }, url?: string): void => {
    const target = url ?? event.url ?? '';
    if (target !== BLANK && botAddressProblem(target) !== null) event.preventDefault();
  };
  contents.on('will-navigate', check);
  contents.on('will-redirect', check);
  contents.on('will-frame-navigate', check);
  contents.setWindowOpenHandler(() => ({ action: 'deny' }));
}

/** Its own world, so page scripts cannot see or change what the driver runs. */
export const BOT_WORLD_ID = 1099;

/** The longest selector a bot may give as a target. */
export const BOT_TARGET_MAX = 500;

function targetJson(target: string): string {
  if (target.length === 0 || target.length > BOT_TARGET_MAX) throw new Error('That target is empty or too long.');
  return JSON.stringify(target);
}

const FIND = (t: string): string =>
  `(() => { try { return document.querySelector(${targetJson(t)}); } catch { return null; } })()`;

/** The most words of a button that are read; one that says more is no button, and is not judged as one. */
const LABEL_MAX = 1_000;

/**
 * What a click at the target presses: the button or link around it, all it says to people who see
 * it and who do not, and the form it sends. A form's fields can take the names of its own members,
 * so those are read past the form. With it the visible text of the page, to find its total in.
 */
const BUTTON = (t: string): string =>
  `(() => {
    const el = ${FIND(t)};
    if (!el) return null;
    const get = (e, name) => Element.prototype.getAttribute.call(e, name) || '';
    const all = (e, css) => Array.from(Element.prototype.querySelectorAll.call(e, css));
    const it = Element.prototype.closest.call(el, 'button, a[href], input, summary, label, [role="button"], [role="link"], [role="menuitem"]') || el;
    const drawn = [it, ...all(it, '*').slice(0, 50)].flatMap((e) => ['::before', '::after'].map((part) => getComputedStyle(e, part).content)).filter((c) => /^".*[\\p{L}\\p{N}]/u.test(c));
    const said = [it.innerText, it instanceof HTMLInputElement ? it.value : '', ...[it, ...all(it, '[aria-label], [title], img[alt], svg title')].flatMap((e) => [get(e, 'aria-label'), get(e, 'title'), get(e, 'alt'), e.tagName.toLowerCase() === 'title' ? e.textContent : '']), ...get(it, 'aria-labelledby').split(/\\s+/).map((id) => (id && document.getElementById(id) ? document.getElementById(id).innerText : '')), ...drawn];
    const form = it instanceof HTMLButtonElement || it instanceof HTMLInputElement ? it.form : null;
    const sends = form !== null && (it.type === 'submit' || it.type === 'image');
    const address = sends ? get(it, 'formaction') || get(form, 'action') : '';
    let action = '';
    try { action = sends ? new URL(address, document.baseURI).href : ''; } catch { action = address; }
    const body = Element.prototype.closest.call(el, 'body');
    return {
      label: said.filter((s) => typeof s === 'string' && s.trim() !== '').join('\\n'),
      type: sends ? it.type : it instanceof HTMLAnchorElement ? 'link' : 'button',
      action,
      method: sends ? (get(it, 'formmethod') || get(form, 'method') || 'get').toLowerCase() : '',
      card: form !== null && all(form, 'input[autocomplete*="cc-"], iframe[src*="stripe"], iframe[src*="checkout"], iframe[name*="card"]').length > 0,
      text: body ? body.innerText.slice(0, ${String(PAGE_TEXT_MAX + 1)}) : null,
    };
  })()`;

/** A BrowserDriver over one bot page. Targets are CSS selectors. */
export class ElectronBotDriver implements BrowserDriver {
  readonly #contents: BotContentsLike;

  constructor(contents: BotContentsLike) {
    this.#contents = contents;
  }

  async open(url: string): Promise<void> {
    await this.#contents.loadURL(url);
  }

  url(): string {
    return this.#contents.isDestroyed() ? BLANK : this.#contents.getURL() || BLANK;
  }

  async field(target: string): Promise<FieldInfo | null> {
    const raw = await this.#run(`(() => {
      const el = ${FIND(target)};
      if (!el || !(el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement || el.isContentEditable)) return null;
      const label = (el.labels && el.labels[0] ? el.labels[0].innerText : '') || el.getAttribute('aria-label') || '';
      return {
        tag: el.tagName.toLowerCase(),
        type: el.getAttribute('type') || '',
        autocomplete: el.getAttribute('autocomplete') || '',
        name: el.getAttribute('name') || '',
        id: el.id || '',
        label: label.slice(0, 200),
        placeholder: (el.getAttribute('placeholder') || '').slice(0, 200),
        inputMode: el.getAttribute('inputmode') || '',
      };
    })()`);
    return readField(raw);
  }

  async type(target: string, text: string): Promise<void> {
    const focused = await this.#run(`(() => { const el = ${FIND(target)}; if (!el) return false; el.focus(); return document.activeElement === el; })()`);
    if (focused !== true) throw new Error('Could not focus that field.');
    await this.#contents.insertText(text);
  }

  async button(target: string): Promise<ButtonInfo | null> {
    return readButton(await this.#run(BUTTON(target)));
  }

  async click(target: string): Promise<void> {
    const clicked = await this.#run(`(() => { const el = ${FIND(target)}; if (!el) return false; el.click(); return true; })()`);
    if (clicked !== true) throw new Error('Nothing found there to click.');
  }

  async read(): Promise<string> {
    const text = await this.#run('document.body ? document.body.innerText : ""');
    return typeof text === 'string' ? text : '';
  }

  async leave(): Promise<void> {
    if (!this.#contents.isDestroyed()) await this.#contents.loadURL(BLANK);
  }

  async close(): Promise<void> {
    if (!this.#contents.isDestroyed()) this.#contents.close();
  }

  async #run(code: string): Promise<unknown> {
    if (this.#contents.isDestroyed()) throw new Error('The page is closed.');
    return this.#contents.executeJavaScriptInIsolatedWorld(BOT_WORLD_ID, [{ code }]);
  }
}

const FIELD_KEYS = ['tag', 'type', 'autocomplete', 'name', 'id', 'label', 'placeholder', 'inputMode'] as const;

/**
 * The same for a button; null when an answer is missing or too long to be one, so nobody judges half
 * of it. Of the page's text only the lines that name a total go on.
 */
function readButton(raw: unknown): ButtonInfo | null {
  if (raw === null || typeof raw !== 'object') return null;
  const { label, type, action, method, card, text } = raw as Record<string, unknown>;
  if (typeof label !== 'string' || typeof type !== 'string' || typeof action !== 'string' || typeof method !== 'string' || typeof card !== 'boolean') return null;
  return label.length > LABEL_MAX ? null : { label, type: type.slice(0, 20), action: action.slice(0, 2_048), method: method.slice(0, 20), card, totals: typeof text === 'string' ? totalLines(text) : null };
}

/** What the page answered is the page's word: keep only short strings under known keys. */
function readField(raw: unknown): FieldInfo | null {
  if (raw === null || typeof raw !== 'object') return null;
  const out: Record<string, string> = {};
  for (const key of FIELD_KEYS) {
    const v = (raw as Record<string, unknown>)[key];
    if (typeof v === 'string') out[key] = v.slice(0, 200);
  }
  return out as FieldInfo;
}
