import path from 'node:path';
import {
  ASK_BAR_ACCELERATOR_DEFAULT,
  ASK_BAR_DRAFT_CHANNEL,
  ASK_BAR_OFFERS,
  askBarDraftPayloadSchema,
  isAskBarAccelerator,
  normaliseAccelerator,
  type AskBarState,
} from '@majarra/shared';
import type { GlobalShortcutLike } from './kill-switch.js';
import { SETTINGS_FILE_NAME, readSettingsFile, writeSettingsKey } from './locale.js';
import type { Logger } from './log.js';
import type { PushTarget } from './run-events.js';

/**
 * The ask bar (P12-B1, ROADMAP R10 "Point at it"): a global hotkey opens a small bar over the app
 * in front; Esc, a click elsewhere or the kill switch hides it. What the person types goes to
 * Majarra's own window as a new chat's draft, so nothing runs until they send it there. Reading the
 * item under the pointer (P12-B2) and answering in the bar (P12-B4) build on this.
 */

export interface AskBarChoice {
  readonly enabled: boolean;
  readonly accelerator: string;
}

export interface AskBarSettings {
  get(): AskBarChoice;
  /** Save the choice. A failed write keeps it for this session only. */
  set(choice: AskBarChoice): AskBarChoice;
}

const SETTINGS_KEY = 'askBar';
const FRESH: AskBarChoice = Object.freeze({ enabled: true, accelerator: ASK_BAR_ACCELERATOR_DEFAULT });

/** The bar's choice in `dataDir/settings.json`; on, with the default chord, until changed. */
export function openAskBarSettings(dataDir: string): AskBarSettings {
  const file = path.join(dataDir, SETTINGS_FILE_NAME);
  const saved = readSettingsFile(file)?.[SETTINGS_KEY] as Partial<AskBarChoice> | undefined;
  const chord = saved && isAskBarAccelerator(saved.accelerator) ? normaliseAccelerator(saved.accelerator) : null;
  let current: AskBarChoice =
    saved && typeof saved.enabled === 'boolean' && chord !== null ? { enabled: saved.enabled, accelerator: chord } : { ...FRESH };
  return {
    get: () => ({ ...current }),
    set(choice) {
      current = { enabled: choice.enabled, accelerator: choice.accelerator };
      writeSettingsKey(dataDir, file, SETTINGS_KEY, current);
      return { ...current };
    },
  };
}

/** The bar's window as AskBar uses it, so tests can stand in for a BrowserWindow. */
export interface AskBarWindowLike {
  isDestroyed(): boolean;
  isVisible(): boolean;
  /** Move to the screen the pointer is on and show with focus, ready to type. */
  present(): void;
  hide(): void;
  destroy(): void;
}

export interface Rect {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

export const ASK_BAR_WIDTH = 640;
export const ASK_BAR_HEIGHT = 132;

/** Where the bar sits on a screen's work area: centred, a quarter of the way down, inside the edges. */
export function askBarBounds(workArea: Rect): Rect {
  const width = Math.max(320, Math.min(ASK_BAR_WIDTH, workArea.width - 32));
  const height = Math.min(ASK_BAR_HEIGHT, workArea.height);
  return {
    x: Math.round(workArea.x + (workArea.width - width) / 2),
    y: Math.round(workArea.y + Math.min(workArea.height * 0.25, workArea.height - height)),
    width,
    height,
  };
}

export interface AskBarOptions {
  readonly globalShortcut: GlobalShortcutLike;
  readonly settings: AskBarSettings;
  /** Make the bar's window. Called the first time the bar opens, and again if it was closed. */
  readonly createWindow: () => AskBarWindowLike;
  /** Give the text to Majarra's own window as a new chat's draft and bring it forward. False if there is none. */
  readonly sendDraft: (text: string) => boolean;
  readonly log: Logger;
}

export class AskBar {
  readonly #options: AskBarOptions;
  #choice: AskBarChoice;
  /** The chord held now, as registered; null when none is. */
  #held: string | null = null;
  #window: AskBarWindowLike | null = null;

  constructor(options: AskBarOptions) {
    this.#options = options;
    this.#choice = options.settings.get();
  }

  /** Register the saved chord if the bar is on. A chord held elsewhere is logged, never fatal. */
  start(): AskBarState {
    if (this.#choice.enabled && !this.#register(this.#choice.accelerator)) {
      this.#options.log({ event: 'ask-bar-hotkey-unavailable', accelerator: this.#choice.accelerator });
    }
    return this.state();
  }

  /**
   * What the settings show. When the bar is on but its chord is held by another app (at start, or
   * a change just refused), a free chord is offered instead; it is tried and let go at once, so
   * nothing changes until the person picks it.
   */
  state(problem: AskBarState['problem'] = null, asked: string | null = null): AskBarState {
    const registered = this.#held !== null;
    const stuck = problem === 'taken' || (this.#choice.enabled && !registered);
    const offer = stuck ? this.#freeChord([this.#choice.accelerator, asked]) : null;
    return { enabled: this.#choice.enabled, accelerator: this.#choice.accelerator, registered, problem, offer };
  }

  /**
   * Turn the bar on or off and choose its chord. A new chord held elsewhere is not taken: the old
   * one stays, nothing is saved and the answer says "taken". Turning on with a chord held elsewhere
   * saves the choice and answers "taken" with registered false.
   */
  set(next: { enabled: boolean; accelerator: string }): AskBarState {
    const chord = normaliseAccelerator(next.accelerator);
    if (chord === null || !isAskBarAccelerator(chord)) throw new TypeError('Not a usable chord');
    if (!next.enabled) {
      this.#unregister();
      this.close();
      this.#choice = this.#options.settings.set({ enabled: false, accelerator: chord });
      return this.state();
    }
    if (this.#held === chord) {
      this.#choice = this.#options.settings.set({ enabled: true, accelerator: chord });
      return this.state();
    }
    const previous = this.#held;
    if (!this.#register(chord)) {
      if (previous !== null) return this.state('taken', chord);
      this.#choice = this.#options.settings.set({ enabled: true, accelerator: chord });
      return this.state('taken', chord);
    }
    if (previous !== null) this.#unregisterChord(previous);
    this.#choice = this.#options.settings.set({ enabled: true, accelerator: chord });
    return this.state();
  }

  /** The hotkey: open the bar, or hide it if it is already showing. */
  toggle(): void {
    if (this.#window && !this.#window.isDestroyed() && this.#window.isVisible()) this.close();
    else this.open();
  }

  open(): void {
    try {
      if (!this.#window || this.#window.isDestroyed()) this.#window = this.#options.createWindow();
      this.#window.present();
    } catch {
      this.#options.log({ event: 'ask-bar-open-failed' });
    }
  }

  /** Hide the bar (Esc, a click elsewhere, after sending, the kill switch). Never throws. */
  close(): void {
    const win = this.#window;
    if (!win || win.isDestroyed()) return;
    try {
      if (win.isVisible()) win.hide();
    } catch {
      // Closing anyway.
    }
  }

  /** Text typed in the bar goes to Majarra's window as a draft; nothing is sent to an engine here. */
  submit(text: string): boolean {
    const trimmed = text.trim();
    if (trimmed.length === 0) return false;
    const sent = this.#options.sendDraft(trimmed);
    this.#options.log({ event: 'ask-bar-submit', sent, length: trimmed.length });
    if (sent) this.close();
    return sent;
  }

  /** Quit: let go of the chord and close the window. Never throws. */
  dispose(): void {
    this.#unregister();
    const win = this.#window;
    this.#window = null;
    if (win && !win.isDestroyed()) {
      try {
        win.destroy();
      } catch {
        // Quitting anyway.
      }
    }
  }

  /** The first offered chord this PC has free, skipping the ones given and the one held. */
  #freeChord(skip: readonly (string | null)[]): string | null {
    for (const chord of ASK_BAR_OFFERS) {
      if (chord === this.#held || skip.includes(chord)) continue;
      let free: boolean;
      try {
        free = this.#options.globalShortcut.register(chord, () => undefined);
      } catch {
        free = false;
      }
      if (!free) continue;
      try {
        this.#options.globalShortcut.unregister(chord);
      } catch {
        // Let go on quit anyway.
      }
      return chord;
    }
    return null;
  }

  #register(chord: string): boolean {
    let ok: boolean;
    try {
      ok = this.#options.globalShortcut.register(chord, () => this.toggle());
    } catch {
      ok = false;
    }
    if (ok) this.#held = chord;
    return ok;
  }

  #unregister(): void {
    if (this.#held !== null) this.#unregisterChord(this.#held);
  }

  #unregisterChord(chord: string): void {
    if (this.#held === chord) this.#held = null;
    try {
      this.#options.globalShortcut.unregister(chord);
    } catch {
      // Already gone.
    }
  }
}

/** Push the bar's text to Majarra's own window as a draft. False when it does not fit or the window is gone. */
export function sendAskBarDraft(target: PushTarget | null, text: string): boolean {
  const parsed = askBarDraftPayloadSchema.safeParse({ text });
  if (!parsed.success || !target || target.isDestroyed()) return false;
  try {
    target.send(ASK_BAR_DRAFT_CHANNEL, parsed.data);
    return true;
  } catch {
    return false;
  }
}
