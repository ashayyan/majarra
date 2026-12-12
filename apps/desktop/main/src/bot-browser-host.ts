import { BotBrowser, type BrowserLogEntry, type PageResume } from '@majarra/core';
import { BROWSER_STEP_MAX, BROWSER_URL_MAX, type BrowserState } from '@majarra/shared';
import { ElectronBotDriver, type BotContentsLike } from './bot-browser-view.js';

/**
 * Holds Majarra's own browser for the window (P11-B9). The view is made the first time a bot
 * opens a page and placed where the renderer says, so the person can watch. While a bot has
 * control the page takes no keys or clicks from the person; when the person takes control the bot waits,
 * and handing back resumes it on the same page. Closing ends the page; the next bot use opens a
 * fresh one.
 */

export interface BotViewLike {
  readonly webContents: BotContentsLike & {
    on(event: 'before-input-event' | 'before-mouse-event', listener: (event: { preventDefault(): void }) => void): void;
  };
  setBounds(bounds: { x: number; y: number; width: number; height: number }): void;
  setVisible(visible: boolean): void;
}

export interface BrowserHostOptions {
  /** A new view in the bots' partition (BOT_VIEW_PREFERENCES). */
  readonly createView: () => BotViewLike;
  /** Add the view to the window, and take it out again. */
  readonly attach: (view: BotViewLike) => void;
  readonly detach: (view: BotViewLike) => void;
  readonly log?: (entry: BrowserLogEntry) => void;
  /** A page read like a human check (P12-D3): its address, to learn the site. */
  readonly onBlocked?: (url: string) => void;
}

export interface BrowserPlace {
  readonly visible: boolean;
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

const HIDDEN: BrowserPlace = { visible: false, x: 0, y: 0, width: 0, height: 0 };

export class BrowserHost {
  readonly #options: BrowserHostOptions;
  #view: BotViewLike | null = null;
  #browser: BotBrowser | null = null;
  #place: BrowserPlace = HIDDEN;
  /** P12-C4: the page open when the browser last closed, until a bot goes back to it. */
  #lastPage: PageResume | null = null;

  constructor(options: BrowserHostOptions) {
    this.#options = options;
  }

  /** The bots' browser, opening a page in the window the first time (or after a close). */
  browser(): BotBrowser {
    if (this.#browser !== null && this.#browser.control !== 'stopped') return this.#browser;
    const view = this.#options.createView();
    // Watching is fine; typing into the page or clicking it is the person's only while they hold
    // control, so a bot's step is never changed under it.
    const personOnly = (event: { preventDefault(): void }): void => {
      if (this.#browser?.control !== 'person') event.preventDefault();
    };
    view.webContents.on('before-input-event', personOnly);
    view.webContents.on('before-mouse-event', personOnly);
    this.#options.attach(view);
    this.#view = view;
    this.#apply();
    this.#browser = new BotBrowser({
      driver: new ElectronBotDriver(view.webContents),
      ...(this.#options.log && { log: this.#options.log }),
      ...(this.#options.onBlocked && { onBlocked: this.#options.onBlocked }),
    });
    return this.#browser;
  }

  /** P12-S1: the open page, for recording what the person does in it; null when closed. */
  contents(): BotContentsLike | null {
    const view = this.#view;
    if (view === null || this.#browser === null || this.#browser.control === 'stopped') return null;
    return view.webContents.isDestroyed() ? null : view.webContents;
  }

  state(): BrowserState {
    const b = this.#browser;
    if (b === null || this.#view === null || b.control === 'stopped') {
      return { open: false, url: '', control: 'stopped', step: null };
    }
    const contents = this.#view.webContents;
    const url = contents.isDestroyed() ? '' : contents.getURL();
    return {
      open: true,
      url: url.length <= BROWSER_URL_MAX ? url : '',
      control: b.control,
      step: b.step === null ? null : b.step.slice(0, BROWSER_STEP_MAX),
    };
  }

  /** The person takes control. With no browser open there is nothing to take. */
  takeControl(step = 'You took control'): BrowserState {
    if (this.state().open) this.#browser?.takeControl(step);
    return this.state();
  }

  handBack(): BrowserState {
    this.#browser?.handBack();
    return this.state();
  }

  /**
   * Close the page. Safe with nothing open. The page and the plain fields a bot typed are kept so a
   * bot can go back to them (P12-C4), except with `forget` (the kill switch), which drops them.
   */
  async close(options: { readonly forget?: boolean } = {}): Promise<BrowserState> {
    const b = this.#browser;
    const view = this.#view;
    this.#browser = null;
    this.#view = null;
    this.#lastPage = options.forget === true ? null : (b?.snapshot() ?? this.#lastPage);
    if (b !== null) await b.stop().catch(() => undefined);
    if (view !== null) this.#options.detach(view);
    return this.state();
  }

  /** The page to go back to, handed over once (P12-C4). */
  takeLastPage(): PageResume | null {
    const page = this.#lastPage;
    this.#lastPage = null;
    return page;
  }

  /** Where the view sits. Remembered, so a view opened later lands in the same place. */
  place(place: BrowserPlace): boolean {
    this.#place = place;
    this.#apply();
    return this.#view !== null;
  }

  #apply(): void {
    const view = this.#view;
    if (view === null) return;
    const p = this.#place;
    const shown = p.visible && p.width > 0 && p.height > 0;
    if (shown) view.setBounds({ x: p.x, y: p.y, width: p.width, height: p.height });
    view.setVisible(shown);
  }
}
