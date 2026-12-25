import path from 'node:path';
import {
  ASK_BAR_ACCELERATOR_DEFAULT,
  ASK_BAR_DRAFT_CHANNEL,
  ASK_BAR_DRAFT_MAX,
  ASK_BAR_OFFERS,
  ASK_BAR_POINT_APPS_MAX,
  askBarDraftPayloadSchema,
  extractFigures,
  factCheckInstructions,
  isAskBarAccelerator,
  normaliseAccelerator,
  pcAppExe,
  type AskBarItem,
  type AskBarState,
  type AttachPickResponse,
} from '@majarra/shared';
import { readPointed, withoutPastedSecrets, type PcPointer, type UntrustedContext } from '@majarra/core';
import type { GlobalShortcutLike } from './kill-switch.js';
import { SETTINGS_FILE_NAME, readSettingsFile, writeSettingsKey } from './settings-file.js';
import type { Logger } from './log.js';
import type { PushTarget } from './run-events.js';

/**
 * The ask bar (P12-B1, ROADMAP R10 "Point at it"): a global hotkey opens a small bar over the app
 * in front; Esc, a click elsewhere or the kill switch hides it. What the person types goes to
 * Majarra's own window as a new chat's draft, so nothing runs until they send it there. Reading the
 * item under the pointer (P12-B2) builds on this. P12-B4: "Ask" starts a new chat instead and the
 * bar shows its answer; the item goes with it as outside text, and the chat opens in Majarra.
 */

export interface AskBarChoice {
  readonly enabled: boolean;
  readonly accelerator: string;
  /** P12-F1: read what the person points at when the bar opens. Off until they turn it on. */
  readonly point: boolean;
  /** The program files the bar may read from, sorted, no duplicates. */
  readonly pointApps: readonly string[];
}

export interface AskBarSettings {
  get(): AskBarChoice;
  /** Save the choice. A failed write keeps it for this session only. */
  set(choice: AskBarChoice): AskBarChoice;
}

const SETTINGS_KEY = 'askBar';
const FRESH: AskBarChoice = Object.freeze({ enabled: true, accelerator: ASK_BAR_ACCELERATOR_DEFAULT, point: false, pointApps: [] });

/** Program files as the bar keeps them: each cut to its file name, lower case, sorted, no duplicates, capped. */
export function keptPointApps(values: unknown): string[] {
  if (!Array.isArray(values)) return [];
  const kept = new Set<string>();
  for (const v of values) {
    const exe = pcAppExe(v);
    if (exe !== null) kept.add(exe);
  }
  return [...kept].sort().slice(0, ASK_BAR_POINT_APPS_MAX);
}

/** The bar's choice in `dataDir/settings.json`; on, with the default chord, until changed. */
export function openAskBarSettings(dataDir: string): AskBarSettings {
  const file = path.join(dataDir, SETTINGS_FILE_NAME);
  const saved = readSettingsFile(file)?.[SETTINGS_KEY] as Partial<AskBarChoice> | undefined;
  const chord = saved && isAskBarAccelerator(saved.accelerator) ? normaliseAccelerator(saved.accelerator) : null;
  let current: AskBarChoice =
    saved && typeof saved.enabled === 'boolean' && chord !== null
      ? { enabled: saved.enabled, accelerator: chord, point: saved.point === true, pointApps: keptPointApps(saved.pointApps) }
      : { ...FRESH };
  return {
    get: () => ({ ...current }),
    set(choice) {
      current = { enabled: choice.enabled, accelerator: choice.accelerator, point: choice.point, pointApps: keptPointApps(choice.pointApps) };
      writeSettingsKey(dataDir, file, SETTINGS_KEY, current);
      return { ...current };
    },
  };
}

/** What a question from the bar started: one run to follow, or (P12-B5) a job. */
export type AskBarStarted = { threadId: string; runId: string } | { threadId: string; jobId: string };

/** What the bar has to show besides the words, so its window is as tall as it needs and no taller. */
export interface AskBarRoom {
  /** What the person pointed at, one line on top. */
  readonly item?: boolean;
  /** Files to send with the question. */
  readonly files?: boolean;
  /** P12-B4: an answer under the box. */
  readonly answer?: boolean;
  /** The question was held back for a key in it: what to do about it shows under the box. */
  readonly held?: boolean;
}

/** The bar's window as AskBar uses it, so tests can stand in for a BrowserWindow. */
export interface AskBarWindowLike {
  isDestroyed(): boolean;
  isVisible(): boolean;
  /** Move to the screen the pointer is on, with this much room, and show with focus, ready to type. */
  present(room: AskBarRoom): void;
  hide(): void;
  destroy(): void;
  /** Grow or shrink where it stands. */
  setRoom?(room: AskBarRoom): void;
}

export interface Rect {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

export const ASK_BAR_WIDTH = 640;
// Two lines of words, the tools and the keys; measured in the page (styles/askbar.css).
export const ASK_BAR_HEIGHT = 168;
// The same with the item on top (P12-F1), and what one row of attached files adds (P12-O3b).
const WITH_ITEM_HEIGHT = 200;
const FILES_HEIGHT = 80;
const ITEM_AND_FILES_HEIGHT = 292;
const HELD_HEIGHT = 148;
// P12-B4: with an answer under the text box.
const ANSWER_HEIGHT = 420;

function heightFor({ held = false, ...room }: AskBarRoom): number {
  const { item = false, files = false, answer = false } = room;
  if (answer) return ANSWER_HEIGHT;
  if (held) return heightFor(room) + HELD_HEIGHT;
  if (item && files) return ITEM_AND_FILES_HEIGHT;
  if (files) return ASK_BAR_HEIGHT + FILES_HEIGHT;
  return item ? WITH_ITEM_HEIGHT : ASK_BAR_HEIGHT;
}

/** Where the bar sits on a screen's work area: centred, a quarter of the way down, inside the edges. */
export function askBarBounds(workArea: Rect, room: AskBarRoom = {}): Rect {
  const width = Math.max(320, Math.min(ASK_BAR_WIDTH, workArea.width - 32));
  const height = Math.min(heightFor(room), workArea.height);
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
  /** P12-B2: reads what is under the pointer or focused. Null where there is no driver (not Windows, e2e). */
  readonly pointer?: PcPointer | null;
  /** Longest wait for that read before the bar opens without an item. */
  readonly pointTimeoutMs?: number;
  /**
   * P12-B4: start a new chat with the text and its first run; the item, when there is one, goes
   * with it as outside text. Throws what the orchestrator throws (busy, budget, cap).
   */
  readonly startAsk?: (input: {
    text: string;
    context: UntrustedContext | null;
    botId: string | null;
    job: boolean;
  }) => AskBarStarted;
  /** P12-B4: show a chat in Majarra's own window and bring it forward. False if there is none. */
  readonly openThread?: (threadId: string) => boolean;
  /**
   * P12-O3b: main's own open dialog for files, over the bar. The bar stays open while it shows (a
   * click in the dialog is not a click elsewhere). Without it, askBar.attach answers NOT_IMPLEMENTED.
   */
  readonly pickFiles?: () => Promise<AttachPickResponse>;
  readonly log: Logger;
}

/** Chats the bar remembers having started, so it opens only those. */
const ASKED_KEPT = 20;

export const ASK_BAR_POINT_TIMEOUT_MS = 700;

/**
 * The draft Majarra's window gets: the person's text, then the item quoted under it so they see
 * exactly what goes with their question before they send it. The item is text read from another
 * app, so it stays quoted; P12-B4 hands it to the bot as untrusted context.
 */
export function askBarDraft(text: string, item: AskBarItem | null): string {
  if (!item) return text;
  const head = [item.exe, item.title].filter((v) => v !== '').join(' · ');
  const label = [item.kind, item.name].filter((v) => v !== '').join(': ');
  const lines = [head, label, ...(item.text === '' ? [] : ['', ...item.text.split('\n')])].filter((v, i) => i > 1 || v !== '');
  const quote = lines.map((line) => (line === '' ? '>' : `> ${line}`)).join('\n');
  const draft = `${text}\n\n${quote}`;
  return draft.length > ASK_BAR_DRAFT_MAX ? `${draft.slice(0, ASK_BAR_DRAFT_MAX - 1)}…` : draft;
}

/**
 * The item as outside text for a run (P12-B4): where it came from (app and window), then what kind
 * of control it is and its name, then its text. The orchestrator quotes it and marks it as data.
 */
export function askBarContext(item: AskBarItem): UntrustedContext {
  const source = [item.exe, item.title].filter((v) => v !== '').join(' · ');
  const label = [item.kind, item.name].filter((v) => v !== '').join(': ');
  const text = [label, item.text].filter((v) => v !== '').join('\n\n');
  return { source, text };
}

/**
 * P12-O3b: the item and the attached files as one piece of outside text: each part keeps its own
 * source line, and the orchestrator quotes the whole and marks it as data.
 */
export function joinAskBarContexts(item: UntrustedContext | null, files: UntrustedContext | null): UntrustedContext | null {
  if (!item || !files) return item ?? files;
  return { source: `${item.source} and ${files.source}`, text: `From ${item.source}:\n${item.text}\n\nFrom ${files.source}:\n${files.text}` };
}

/** A short title for a chat the bar starts: the first line of the question, cut. */
export function askBarTitle(text: string): string {
  const first = withoutPastedSecrets(text).trim().split('\n')[0]?.trim() ?? '';
  return first.length > 60 ? `${first.slice(0, 59)}…` : first;
}

export class AskBar {
  readonly #options: AskBarOptions;
  #choice: AskBarChoice;
  /** The chord held now, as registered; null when none is. */
  #held: string | null = null;
  #window: AskBarWindowLike | null = null;
  /** What the bar read as it opened; cleared when it closes. */
  #item: AskBarItem | null = null;
  /** True while the bar is reading before it shows, so a second press does not read twice. */
  #opening = false;
  /** P12-B5: the run the bar started last, until it ends. */
  #running: string | null = null;
  /** Chats the bar started (P12-B4), newest last. */
  #asked: string[] = [];
  /** P12-O3b: true while main's file dialog shows over the bar, so its focus going there keeps the bar. */
  #picking = false;
  /** P12-O3b: files were picked and not sent yet. The page keeps them while the bar hides. */
  #files = false;
  /** An answer shows, over or not, until the bar hides. */
  #answered = false;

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
    return {
      enabled: this.#choice.enabled,
      accelerator: this.#choice.accelerator,
      registered,
      problem,
      offer,
      point: this.#choice.point,
      pointApps: [...this.#choice.pointApps],
    };
  }

  /**
   * Turn the bar on or off and choose its chord. A new chord held elsewhere is not taken: the old
   * one stays, nothing is saved and the answer says "taken". Turning on with a chord held elsewhere
   * saves the choice and answers "taken" with registered false.
   */
  set(next: { enabled: boolean; accelerator: string; point?: boolean; pointApps?: readonly string[] }): AskBarState {
    const chord = normaliseAccelerator(next.accelerator);
    if (chord === null || !isAskBarAccelerator(chord)) throw new TypeError('Not a usable chord');
    const point = next.point ?? this.#choice.point;
    const pointApps = next.pointApps === undefined ? this.#choice.pointApps : keptPointApps(next.pointApps);
    const save = (enabled: boolean) => {
      this.#choice = this.#options.settings.set({ enabled, accelerator: chord, point, pointApps });
    };
    if (!point) this.#item = null;
    if (!next.enabled) {
      this.#unregister();
      this.close();
      save(false);
      return this.state();
    }
    if (this.#held === chord) {
      save(true);
      return this.state();
    }
    const previous = this.#held;
    if (!this.#register(chord)) {
      if (previous !== null) return this.state('taken', chord);
      save(true);
      return this.state('taken', chord);
    }
    if (previous !== null) this.#unregisterChord(previous);
    save(true);
    return this.state();
  }

  /** What the bar read as it opened, for its chip; null when nothing was read. */
  item(): AskBarItem | null {
    return this.#item === null ? null : { ...this.#item };
  }

  /** The hotkey: open the bar, or hide it if it is already showing. */
  toggle(): void {
    if (this.#window && !this.#window.isDestroyed() && this.#window.isVisible()) this.close();
    else void this.open();
  }

  /**
   * Read what the person points at (when they turned that on), then show the bar. The read comes
   * first because showing the bar takes the focus away from the app they were in. Resolves once
   * the bar is showing or failed to; never throws.
   */
  open(): Promise<void> {
    if (this.#opening) return Promise.resolve();
    if (!this.#wantsRead()) {
      this.#item = null;
      this.#show();
      return Promise.resolve();
    }
    this.#opening = true;
    return this.#readItem()
      .catch(() => null)
      .then((item) => {
        this.#item = item;
        this.#show();
      })
      .finally(() => {
        this.#opening = false;
      });
  }

  #show(): void {
    try {
      if (!this.#window || this.#window.isDestroyed()) this.#window = this.#options.createWindow();
      this.#window.present(this.#room());
    } catch {
      this.#options.log({ event: 'ask-bar-open-failed' });
    }
  }

  /** P12-B5: a run the bar started that is still going (it may wait on an approval) keeps the room for its answer. */
  #room(): AskBarRoom {
    return { item: this.#item !== null, files: this.#files, answer: this.#answered || this.#running !== null };
  }

  #giveRoom(room: AskBarRoom): void {
    try {
      const win = this.#window;
      if (win && !win.isDestroyed()) win.setRoom?.(room);
    } catch {
      // It still works; it just scrolls in the room it has.
    }
  }

  /** The question was held back: the bar grows for what it says about it. */
  held(): void {
    this.#giveRoom({ ...this.#room(), held: true });
  }

  #wantsRead(): boolean {
    return this.#choice.point && this.#choice.pointApps.length > 0 && Boolean(this.#options.pointer);
  }

  /** The bar lost the focus: hide it, unless the focus went to the file dialog over it (P12-O3b). */
  blur(): void {
    if (!this.#picking) this.close();
  }

  /**
   * P12-O3b: main's own dialog for files to send with the next question, over the bar. Null when
   * there is no dialog here. One at a time: a second press while it shows gets no files.
   */
  async attach(): Promise<AttachPickResponse | null> {
    const pick = this.#options.pickFiles;
    if (!pick) return null;
    if (this.#picking) return { files: [], refused: [] };
    this.#picking = true;
    try {
      const picked = await pick();
      this.#options.log({ event: 'ask-bar-attach', files: picked.files.length, refused: picked.refused.length });
      if (picked.files.length > 0) {
        this.#files = true;
        this.#giveRoom(this.#room());
      }
      return picked;
    } finally {
      this.#picking = false;
    }
  }

  /** Hide the bar (Esc, a click elsewhere, after sending, the kill switch). Never throws. */
  close(): void {
    this.#item = null;
    this.#answered = false;
    const win = this.#window;
    if (!win || win.isDestroyed()) return;
    try {
      if (win.isVisible()) win.hide();
    } catch {
      // Closing anyway.
    }
  }

  /**
   * P12-B4: start a new chat with the text and answer it in the bar, which grows to show the
   * answer. The item read as the bar opened goes with it as outside text unless the person took it
   * off. Null when the bar cannot start a chat here (no engine); throws what the orchestrator
   * throws (busy, budget, cap), writing nothing.
   */
  ask(
    text: string,
    withItem = true,
    botId: string | null = null,
    job = false,
    factCheck = false,
    files: UntrustedContext | null = null,
  ): AskBarStarted | null {
    const trimmed = text.trim();
    const start = this.#options.startAsk;
    if (trimmed.length === 0) throw new TypeError('Nothing to ask');
    if (!start) return null;
    const item = withItem ? this.#item : null;
    // P12-B6: the figures are read here from the item, so the bot gets the list it is to check and
    // the item itself still goes only as outside text.
    const figures = factCheck ? extractFigures(item?.text ?? '') : [];
    if (factCheck && figures.length === 0) throw new TypeError('No figures to check');
    const question = factCheck ? `${trimmed}\n\n${factCheckInstructions(figures)}` : trimmed;
    // P12-O3b: attached files go as outside text too, beside the item.
    const context = joinAskBarContexts(item ? askBarContext(item) : null, files);
    const started = start({ text: question, context, botId, job });
    this.#options.log({
      event: 'ask-bar-ask',
      length: trimmed.length,
      item: item !== null,
      files: files !== null,
      bot: botId !== null,
      job,
      ...(factCheck && { figures: figures.length }),
    });
    this.#asked = [...this.#asked.filter((id) => id !== started.threadId), started.threadId].slice(-ASKED_KEPT);
    // A job's runs come and go; the bar only follows a single answer (P12-B5).
    this.#running = 'runId' in started ? started.runId : null;
    this.#item = null;
    if (files !== null) this.#files = false;
    this.#answered = true;
    this.#giveRoom(this.#room());
    return started;
  }

  /** P12-B5: a run ended; if it was the bar's, the bar opens short again next time. */
  runEnded(runId: string): void {
    if (this.#running === runId) this.#running = null;
  }

  /** P12-B4: show a chat the bar started in Majarra's window, then hide the bar. False otherwise. */
  openThread(threadId: string): boolean {
    if (!this.#asked.includes(threadId) || !this.#options.openThread) return false;
    const opened = this.#options.openThread(threadId);
    this.#options.log({ event: 'ask-bar-open-thread', opened });
    if (opened) this.close();
    return opened;
  }

  /** Text typed in the bar goes to Majarra's window as a draft; nothing is sent to an engine here. */
  submit(text: string, withItem = true): boolean {
    const trimmed = text.trim();
    if (trimmed.length === 0) return false;
    const item = withItem ? this.#item : null;
    const sent = this.#options.sendDraft(askBarDraft(trimmed, item));
    this.#options.log({ event: 'ask-bar-submit', sent, length: trimmed.length, item: item !== null });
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

  /**
   * The item under the pointer, or else the focused one, from an app the person allowed. Nothing is
   * read while pointing is off or no app is allowed; a slow read gives up and the bar opens empty.
   */
  async #readItem(): Promise<AskBarItem | null> {
    const pointer = this.#options.pointer;
    const apps = this.#choice.pointApps;
    if (!this.#wantsRead() || !pointer) return null;
    const allowed = (exe: string) => apps.includes(exe);
    const timeout = new AbortController();
    const timer = setTimeout(() => timeout.abort(), this.#options.pointTimeoutMs ?? ASK_BAR_POINT_TIMEOUT_MS);
    try {
      const giveUp = new Promise<null>((resolve) => timeout.signal.addEventListener('abort', () => resolve(null), { once: true }));
      for (const mode of ['pointer', 'focus'] as const) {
        const result = await Promise.race([readPointed(pointer, mode, { allowed }, timeout.signal), giveUp]);
        if (result === null) {
          this.#options.log({ event: 'ask-bar-point', result: 'timeout' });
          return null;
        }
        if (result.status === 'item') {
          this.#options.log({ event: 'ask-bar-point', result: 'item', mode });
          return result.item;
        }
        // A password field or a closed app under the pointer is final: the focused item is not
        // read instead. Nothing there, or an app not allowed, falls back to what has the focus.
        if (result.reason !== 'nothing' && result.reason !== 'not-allowed') {
          this.#options.log({ event: 'ask-bar-point', result: result.reason });
          return null;
        }
      }
      this.#options.log({ event: 'ask-bar-point', result: 'nothing' });
      return null;
    } finally {
      clearTimeout(timer);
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

/** P12-B4: tell Majarra's own window to show a chat the bar started. False when the window is gone. */
export function sendAskBarOpen(target: PushTarget | null, threadId: string): boolean {
  const parsed = askBarDraftPayloadSchema.safeParse({ threadId });
  if (!parsed.success || !target || target.isDestroyed()) return false;
  try {
    target.send(ASK_BAR_DRAFT_CHANNEL, parsed.data);
    return true;
  } catch {
    return false;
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
