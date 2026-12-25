import {
  BLANK,
  BOT_PARTITION_PREFIX,
  BotBrowser,
  botAddressProblem,
  botPartition,
  BROWSER_TABS_MAX,
  type BrowserDriver,
  type BrowserLogEntry,
  type BrowserTab,
  type BrowserTabsDriver,
  type ButtonInfo,
  type FieldInfo,
  type PageResume,
} from '@majarra/core';
import {
  BROWSER_STEP_MAX,
  BROWSER_TITLE_MAX,
  BROWSER_URL_MAX,
  type BrowserAction,
  type BrowserActProblem,
  type BrowserState,
} from '@majarra/shared';
import { ElectronBotDriver, type BotContentsLike } from './bot-browser-view.js';

/**
 * Majarra's own browser (P11-B9), one per bot. Every bot has its own session partition (its own
 * cookies and sign-ins) and its own tabs, up to BROWSER_TABS_MAX. Its pages are views in the
 * window; only the browser of the bot whose chat is open is shown, every other stays hidden but
 * alive, so hiding the panel or opening another chat loses nothing. A bot's browser ends only when
 * it is closed, cleared, its bot is deleted, or the kill switch runs.
 *
 * While a bot has control the page takes no keys or clicks from the person; when the person takes
 * control the bot waits, and the person may type, paste, go back or forward, open an address and
 * switch tabs. Handing back tells the bot what changed.
 */

export interface BotViewLike {
  readonly webContents: BotContentsLike & {
    on(event: 'before-input-event' | 'before-mouse-event', listener: (event: { preventDefault(): void }) => void): void;
  };
  setBounds(bounds: { x: number; y: number; width: number; height: number }): void;
  setVisible(visible: boolean): void;
}

export interface BrowserPlace {
  readonly visible: boolean;
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

const HIDDEN: BrowserPlace = { visible: false, x: 0, y: 0, width: 0, height: 0 };

export interface BrowserHostOptions {
  /** A new view in this partition (BOT_VIEW_PREFERENCES with the partition). */
  readonly createView: (partition: string) => BotViewLike;
  /** Add the view to the window, and take it out again. */
  readonly attach: (view: BotViewLike) => void;
  readonly detach: (view: BotViewLike) => void;
  readonly log?: (entry: BrowserLogEntry) => void;
  /** A page read like a human check (P12-D3): its address, to learn the site. */
  readonly onBlocked?: (url: string) => void;
  /** Whose browser (null: the shared one of chats with no bot). */
  readonly botId?: string | null;
  /** Tab ids, unique across every bot's browser. */
  readonly nextTabId?: () => number;
}

interface Tab {
  readonly id: number;
  readonly view: BotViewLike;
  readonly driver: ElectronBotDriver;
}

export type BrowserActResult = { readonly done: boolean; readonly problem: BrowserActProblem | null };

const cut = (text: string, max: number): string => (text.length <= max ? text : '');

export function closedState(botId: string | null): BrowserState {
  return { open: false, url: '', control: 'stopped', step: null, botId, title: '', tabs: [], canGoBack: false, canGoForward: false };
}

function titleOf(contents: BotContentsLike): string {
  if (contents.isDestroyed()) return '';
  try {
    return (contents.getTitle?.() ?? '').slice(0, BROWSER_TITLE_MAX);
  } catch {
    return '';
  }
}

function urlOf(contents: BotContentsLike): string {
  if (contents.isDestroyed()) return BLANK;
  return contents.getURL() || BLANK;
}

/** One bot's browser: its tabs, its control, where it sits. */
export class BrowserHost {
  readonly #options: BrowserHostOptions;
  readonly #partition: string;
  readonly #botId: string | null;
  readonly #tabs: Tab[] = [];
  #active: Tab | null = null;
  #browser: BotBrowser | null = null;
  #place: BrowserPlace = HIDDEN;
  /** P12-C4: the page open when the browser last closed, until the bot goes back to it. */
  #lastPage: PageResume | null = null;
  #ownTabIds = 0;

  constructor(options: BrowserHostOptions) {
    this.#options = options;
    this.#botId = options.botId ?? null;
    this.#partition = botPartition(this.#botId);
  }

  get partition(): string {
    return this.#partition;
  }

  /** The bot's browser, opening its first tab the first time (or after a close). */
  browser(): BotBrowser {
    if (this.#browser !== null && this.#browser.control !== 'stopped') return this.#browser;
    // A bot that stopped its own browser closed its tabs; take out anything left.
    this.#dropTabs();
    this.#openTab();
    this.#browser = new BotBrowser({
      driver: new TabbedDriver(this),
      ...(this.#options.log && { log: this.#options.log }),
      ...(this.#options.onBlocked && { onBlocked: this.#options.onBlocked }),
    });
    return this.#browser;
  }

  #live(): BotBrowser | null {
    const b = this.#browser;
    return b === null || b.control === 'stopped' || this.#active === null ? null : b;
  }

  /** P12-S1: the open tab, for recording what the person does in it; null when closed. */
  contents(): BotContentsLike | null {
    const tab = this.#active;
    if (this.#live() === null || tab === null) return null;
    return tab.view.webContents.isDestroyed() ? null : tab.view.webContents;
  }

  state(): BrowserState {
    const b = this.#live();
    const active = this.#active;
    if (b === null || active === null) return closedState(this.#botId);
    const contents = active.view.webContents;
    const history = contents.isDestroyed() ? undefined : contents.navigationHistory;
    return {
      open: true,
      url: cut(contents.isDestroyed() ? '' : contents.getURL(), BROWSER_URL_MAX),
      control: b.control,
      step: b.step === null ? null : b.step.slice(0, BROWSER_STEP_MAX),
      botId: this.#botId,
      title: titleOf(contents),
      tabs: this.#tabList().map((t) => ({ ...t, url: cut(t.url, BROWSER_URL_MAX) })),
      canGoBack: history?.canGoBack() ?? false,
      canGoForward: history?.canGoForward() ?? false,
    };
  }

  /** The person takes control. With no browser open there is nothing to take. */
  takeControl(step = 'You took control'): BrowserState {
    this.#live()?.takeControl(step);
    return this.state();
  }

  /**
   * Opens a page that waits for the person (a sign-in, a human check) in a tab of its own, in their
   * hands: what the bot has open stays as it is. False for an address no bot may open, and with no
   * room for a tab.
   */
  async openForPerson(url: string): Promise<boolean> {
    if (botAddressProblem(url) !== null) return false;
    const blank = this.#live() === null;
    this.browser().takeControl('You opened this page');
    return (await this.act(blank ? 'go' : 'newTab', { url })).done;
  }

  handBack(): BrowserState {
    this.#browser?.handBack();
    return this.state();
  }

  /**
   * What the person does in the page while they hold control. Main judges every address; none of
   * it runs while the bot drives.
   */
  async act(action: BrowserAction, input: { readonly url?: string; readonly tabId?: number } = {}): Promise<BrowserActResult> {
    const b = this.#live();
    const tab = this.#active;
    if (b === null || tab === null) return { done: false, problem: 'closed' };
    if (b.control !== 'person') return { done: false, problem: 'not-in-control' };
    const contents = tab.view.webContents;
    const done: BrowserActResult = { done: true, problem: null };
    switch (action) {
      case 'back':
        if (contents.navigationHistory?.canGoBack()) contents.navigationHistory.goBack();
        return done;
      case 'forward':
        if (contents.navigationHistory?.canGoForward()) contents.navigationHistory.goForward();
        return done;
      case 'reload':
        contents.reload?.();
        return done;
      case 'paste':
        // The page reads the person's own clipboard, as Ctrl+V would; main never reads it.
        contents.paste?.();
        return done;
      case 'go': {
        const url = input.url ?? '';
        if (botAddressProblem(url) !== null) return { done: false, problem: 'address' };
        void contents.loadURL(url).catch(() => undefined);
        return done;
      }
      case 'newTab': {
        if (input.url !== undefined && botAddressProblem(input.url) !== null) return { done: false, problem: 'address' };
        if (this.#tabs.length >= BROWSER_TABS_MAX) return { done: false, problem: 'tab-limit' };
        const opened = this.#openTab();
        if (input.url !== undefined) void opened.view.webContents.loadURL(input.url).catch(() => undefined);
        return done;
      }
      case 'switchTab':
        return this.activate(input.tabId ?? 0) ? done : { done: false, problem: 'unknown-tab' };
      case 'closeTab':
        return (await this.closeTab(input.tabId ?? 0)) ? done : { done: false, problem: 'unknown-tab' };
    }
  }

  /**
   * Close the pages. Safe with nothing open. The page and the plain fields a bot typed are kept so
   * the bot can go back to them (P12-C4), except with `forget` (the kill switch, a clear), which
   * drops them. Sign-ins stay in the partition.
   */
  async close(options: { readonly forget?: boolean } = {}): Promise<BrowserState> {
    const b = this.#browser;
    this.#browser = null;
    this.#lastPage = options.forget === true ? null : (b?.snapshot() ?? this.#lastPage);
    if (b !== null) await b.stop().catch(() => undefined);
    this.#dropTabs();
    return this.state();
  }

  /** The page to go back to, handed over once (P12-C4). */
  takeLastPage(): PageResume | null {
    const page = this.#lastPage;
    this.#lastPage = null;
    return page;
  }

  /** Where the view sits, or hidden. Remembered, so a tab opened later lands in the same place. */
  place(place: BrowserPlace): boolean {
    this.#place = place;
    this.#apply();
    return this.#active !== null;
  }

  // Tabs. The bot's driver and the person's actions both come through here.

  #tabList(): BrowserTab[] {
    return this.#tabs.map((t) => ({
      id: t.id,
      url: urlOf(t.view.webContents),
      title: titleOf(t.view.webContents),
      active: t === this.#active,
    }));
  }

  tabList(): readonly BrowserTab[] {
    return this.#tabList();
  }

  activeDriver(): ElectronBotDriver | null {
    return this.#active?.driver ?? null;
  }

  activeTitle(): string {
    return this.#active === null ? '' : titleOf(this.#active.view.webContents);
  }

  /** A new tab, made the active one. The caller keeps the cap. */
  #openTab(): Tab {
    const view = this.#options.createView(this.#partition);
    // Watching is fine; typing into the page or clicking it is the person's only while they hold
    // control, so a bot's step is never changed under it.
    const personOnly = (event: { preventDefault(): void }): void => {
      if (this.#browser?.control !== 'person') event.preventDefault();
    };
    view.webContents.on('before-input-event', personOnly);
    view.webContents.on('before-mouse-event', personOnly);
    this.#options.attach(view);
    const id = this.#options.nextTabId?.() ?? (this.#ownTabIds += 1);
    const tab: Tab = { id, view, driver: new ElectronBotDriver(view.webContents) };
    this.#tabs.push(tab);
    this.#active = tab;
    this.#apply();
    return tab;
  }

  async openTab(url: string): Promise<void> {
    if (this.#tabs.length >= BROWSER_TABS_MAX) throw new Error('Too many tabs.');
    const tab = this.#openTab();
    await tab.driver.open(url);
  }

  activate(id: number): boolean {
    const tab = this.#tabs.find((t) => t.id === id);
    if (tab === undefined) return false;
    this.#active = tab;
    this.#apply();
    return true;
  }

  /** Close one tab. The last tab is never closed: it is left blank, so the browser stays open. */
  async closeTab(id: number): Promise<boolean> {
    const index = this.#tabs.findIndex((t) => t.id === id);
    const tab = this.#tabs[index];
    if (tab === undefined) return false;
    if (this.#tabs.length === 1) {
      await tab.driver.leave().catch(() => undefined);
      return true;
    }
    this.#tabs.splice(index, 1);
    if (this.#active === tab) this.#active = this.#tabs[Math.min(index, this.#tabs.length - 1)] ?? null;
    this.#endTab(tab);
    this.#apply();
    return true;
  }

  /** Every tab closed and out of the window. */
  #dropTabs(): void {
    for (const tab of this.#tabs.splice(0)) this.#endTab(tab);
    this.#active = null;
  }

  #endTab(tab: Tab): void {
    tab.view.setVisible(false);
    if (!tab.view.webContents.isDestroyed()) tab.view.webContents.close();
    this.#options.detach(tab.view);
  }

  /** Only the active tab of a shown browser is drawn; every other tab is hidden. */
  #apply(): void {
    const p = this.#place;
    const shown = p.visible && p.width > 0 && p.height > 0;
    for (const tab of this.#tabs) {
      if (tab !== this.#active) {
        tab.view.setVisible(false);
        continue;
      }
      if (shown) tab.view.setBounds({ x: p.x, y: p.y, width: p.width, height: p.height });
      tab.view.setVisible(shown);
    }
  }
}

/** The driver the bot's BotBrowser holds: every call acts on the active tab. */
class TabbedDriver implements BrowserDriver {
  readonly #host: BrowserHost;
  readonly tabs: BrowserTabsDriver;

  constructor(host: BrowserHost) {
    this.#host = host;
    this.tabs = {
      list: () => host.tabList(),
      open: (url) => host.openTab(url),
      activate: (id) => host.activate(id),
      close: (id) => host.closeTab(id),
    };
  }

  #tab(): ElectronBotDriver {
    const d = this.#host.activeDriver();
    if (d === null) throw new Error('The page is closed.');
    return d;
  }

  open(url: string): Promise<void> {
    return this.#tab().open(url);
  }

  url(): string {
    return this.#host.activeDriver()?.url() ?? BLANK;
  }

  title(): string {
    return this.#host.activeTitle();
  }

  field(target: string): Promise<FieldInfo | null> {
    return this.#tab().field(target);
  }

  type(target: string, text: string): Promise<void> {
    return this.#tab().type(target, text);
  }

  button(target: string): Promise<ButtonInfo | null> {
    return this.#tab().button(target);
  }

  click(target: string): Promise<void> {
    return this.#tab().click(target);
  }

  clickIf(target: string, same: (now: ButtonInfo | null) => boolean): Promise<boolean> {
    return this.#tab().clickIf(target, same);
  }

  read(): Promise<string> {
    return this.#tab().read();
  }

  async leave(): Promise<void> {
    await this.#host.activeDriver()?.leave();
  }

  /** The bot stopped its browser: every tab ends. */
  async close(): Promise<void> {
    await this.#host.close();
  }
}

export interface BotBrowsersOptions {
  readonly createView: (partition: string) => BotViewLike;
  readonly attach: (view: BotViewLike) => void;
  readonly detach: (view: BotViewLike) => void;
  readonly log?: (entry: BrowserLogEntry) => void;
  readonly onBlocked?: (url: string) => void;
  /** Make a partition's session safe before its first page opens (hardening, network rules). */
  readonly prepare?: (partition: string) => void;
  /** Forget everything a partition kept: cookies, storage, cache. */
  readonly clearData?: (partition: string) => Promise<void>;
}

/**
 * Every bot's browser, keyed by bot (null: the shared one). Only one is shown at a time: the one
 * the renderer last placed, for the chat that is open.
 */
export class BotBrowsers {
  readonly #options: BotBrowsersOptions;
  readonly #hosts = new Map<string, BrowserHost>();
  #shown: string | null = null;
  #place: BrowserPlace = HIDDEN;
  #tabIds = 0;

  constructor(options: BotBrowsersOptions) {
    this.#options = options;
  }

  /** This bot's browser host, made the first time. Throws for anything that is not a bot id. */
  host(botId: string | null): BrowserHost {
    const partition = botPartition(botId);
    let host = this.#hosts.get(partition);
    if (host === undefined) {
      this.#options.prepare?.(partition);
      host = new BrowserHost({
        createView: this.#options.createView,
        attach: this.#options.attach,
        detach: this.#options.detach,
        ...(this.#options.log && { log: this.#options.log }),
        ...(this.#options.onBlocked && { onBlocked: this.#options.onBlocked }),
        botId: botId === null ? null : botId.toLowerCase(),
        nextTabId: () => (this.#tabIds += 1),
      });
      this.#hosts.set(partition, host);
      host.place(this.#shown === partition ? this.#place : HIDDEN);
    }
    return host;
  }

  #existing(botId: string | null): BrowserHost | undefined {
    try {
      return this.#hosts.get(botPartition(botId));
    } catch {
      return undefined;
    }
  }

  browser(botId: string | null): BotBrowser {
    return this.host(botId).browser();
  }

  takeLastPage(botId: string | null): PageResume | null {
    return this.#existing(botId)?.takeLastPage() ?? null;
  }

  state(botId: string | null): BrowserState {
    return this.#existing(botId)?.state() ?? closedState(botId === null ? null : botId.toLowerCase());
  }

  takeControl(botId: string | null): BrowserState {
    this.#existing(botId)?.takeControl();
    return this.state(botId);
  }

  openForPerson(botId: string | null, url: string): Promise<boolean> {
    return this.host(botId).openForPerson(url);
  }

  handBack(botId: string | null): BrowserState {
    this.#existing(botId)?.handBack();
    return this.state(botId);
  }

  async act(
    botId: string | null,
    action: BrowserAction,
    input: { readonly url?: string; readonly tabId?: number } = {},
  ): Promise<BrowserActResult & { readonly view: BrowserState }> {
    const host = this.#existing(botId);
    const result: BrowserActResult = host === undefined ? { done: false, problem: 'closed' } : await host.act(action, input);
    return { ...result, view: this.state(botId) };
  }

  async close(botId: string | null, options: { readonly forget?: boolean } = {}): Promise<BrowserState> {
    await this.#existing(botId)?.close(options);
    return this.state(botId);
  }

  /** Close the bot's pages and forget everything its browser kept. */
  async clear(botId: string | null): Promise<BrowserState> {
    const partition = botPartition(botId);
    const host = this.#hosts.get(partition);
    if (host !== undefined) {
      await host.close({ forget: true });
      this.#hosts.delete(partition);
    }
    await this.#options.clearData?.(partition).catch(() => undefined);
    return this.state(botId);
  }

  /** A deleted bot's browser goes with it: its pages, and everything its partition kept. */
  async forgetBot(botId: string): Promise<void> {
    try {
      botPartition(botId);
    } catch {
      return;
    }
    await this.clear(botId);
  }

  /** The kill switch, and quitting: every bot's pages close. */
  async closeAll(options: { readonly forget?: boolean } = {}): Promise<void> {
    await Promise.all([...this.#hosts.values()].map((h) => h.close(options)));
  }

  /** Show this bot's browser where the renderer says, and hide every other. */
  place(botId: string | null, place: BrowserPlace): boolean {
    const partition = botPartition(botId);
    // Hiding a browser that is not the one on show changes nothing.
    if (!place.visible && this.#shown !== partition) return this.#hosts.get(partition)?.state().open ?? false;
    this.#shown = partition;
    this.#place = place;
    for (const [key, host] of this.#hosts) host.place(key === partition ? place : HIDDEN);
    return this.#hosts.get(partition)?.state().open ?? false;
  }

  /** The bot whose browser shows (or showed last): null for the shared one. */
  shownBot(): string | null {
    const shown = this.#shown;
    return shown !== null && shown.startsWith(BOT_PARTITION_PREFIX) ? shown.slice(BOT_PARTITION_PREFIX.length) : null;
  }

  /** P12-S1: the open tab of the browser on show, for recording. */
  contents(): BotContentsLike | null {
    return this.#existing(this.shownBot())?.contents() ?? null;
  }
}
