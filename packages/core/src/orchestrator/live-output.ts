import type { Redactor } from '../secrets/redact.js';
import type { FrameTimers } from './orchestrator.js';

/** How often a running command's output goes out. */
export const LIVE_FRAME_MS = 100;
/** Longest line, or private key, held back whole; past it the rest of it is left out. */
export const LIVE_HELD_MAX = 64_000;
/** One piece on the push channel, and as much as the window shows. */
const LIVE_CHUNK_MAX = 4_000;

const KEY_BEGIN = /-----BEGIN [A-Z0-9 ]*PRIVATE KEY(?: BLOCK)?-----/g;
const KEY_END = /-----END [A-Z0-9 ]*PRIVATE KEY(?: BLOCK)?-----/;

interface Held {
  /** The start of a line or a key whose end has not come yet, as the engine sent it. */
  raw: string;
  /** What is left out until its end, because it is too long to hold. */
  skip: 'line' | 'key' | null;
}

export interface LiveOutputOptions {
  readonly redactor: Redactor;
  readonly send: (toolCallId: string, chunk: string) => void;
  readonly timers: FrameTimers;
}

/** Where the last whole line ends, before a private key that is still open. */
function wholeUntil(raw: string): { readonly end: number; readonly inKey: boolean } {
  for (const begin of raw.matchAll(KEY_BEGIN)) {
    if (!KEY_END.test(raw.slice(begin.index))) return { end: raw.lastIndexOf('\n', begin.index) + 1, inKey: true };
  }
  return { end: Math.max(raw.lastIndexOf('\n'), raw.lastIndexOf('\r')) + 1, inKey: false };
}

/**
 * The output of a run's commands while they work, for the window only: nothing here is stored. An
 * engine sends it in pieces of any size, so a secret may be split over two. Only whole lines are
 * masked and sent, and a private key only once all of it is there. A secret of several lines that
 * is not a key is masked when its lines come together.
 */
export class LiveOutput {
  readonly #o: LiveOutputOptions;
  readonly #held = new Map<string, Held>();
  #timer: unknown = null;
  #closed = false;

  constructor(options: LiveOutputOptions) {
    this.#o = options;
  }

  add(toolCallId: string, chunk: string): void {
    if (this.#closed) return;
    const held = this.#held.get(toolCallId) ?? { raw: '', skip: null };
    this.#held.set(toolCallId, held);
    held.raw += chunk;
    this.#timer ??= this.#o.timers.set(() => this.#frame(), LIVE_FRAME_MS);
  }

  /** The command finished: what is left of it goes out now. */
  end(toolCallId: string): void {
    const held = this.#held.get(toolCallId);
    if (!held) return;
    this.#held.delete(toolCallId);
    this.#skip(held);
    if (held.skip === null) this.#send(toolCallId, this.#o.redactor.text(held.raw));
  }

  /** The run ended: its commands did too. */
  close(): void {
    for (const id of [...this.#held.keys()]) this.end(id);
    if (this.#timer !== null) this.#o.timers.clear(this.#timer);
    this.#timer = null;
    this.#closed = true;
  }

  #frame(): void {
    this.#timer = null;
    for (const [id, held] of this.#held) this.#send(id, this.#whole(held));
  }

  /** The whole lines that came, masked. The rest waits for its end. */
  #whole(held: Held): string {
    this.#skip(held);
    if (held.skip !== null) return '';
    const { end, inKey } = wholeUntil(held.raw);
    const ready = this.#o.redactor.text(held.raw.slice(0, end));
    held.raw = held.raw.slice(end);
    if (held.raw.length <= LIVE_HELD_MAX) return ready;
    held.skip = inKey ? 'key' : 'line';
    this.#skip(held);
    return `${ready}…`;
  }

  /** Drops what is being left out, up to its end; the line break after it stays. */
  #skip(held: Held): void {
    if (held.skip === null) return;
    const end = held.skip === 'line' ? /[\r\n]/.exec(held.raw)?.index : endOfKey(held.raw);
    // The end of a key may itself be split, so enough of the last piece stays to see it.
    held.raw = end === undefined ? held.raw.slice(-100) : held.raw.slice(end);
    if (end !== undefined) held.skip = null;
  }

  #send(toolCallId: string, text: string): void {
    // The window shows the newest characters only.
    const chunk = text.slice(-LIVE_CHUNK_MAX).replace(/^[\uDC00-\uDFFF]/, '');
    if (chunk !== '') this.#o.send(toolCallId, chunk);
  }
}

function endOfKey(raw: string): number | undefined {
  const found = KEY_END.exec(raw);
  return found === null ? undefined : found.index + found[0].length;
}
