import { timingSafeEqual } from 'node:crypto';

/**
 * Pairing a Telegram chat with Majarra (P8-B6). Majarra shows a one-time code in Settings; the
 * person sends it to their bot from their own Telegram chat, and that chat is paired. Only paired
 * chats are ever run. The code lasts TELEGRAM_PAIR_MINUTES, is taken once, and is dropped after
 * TELEGRAM_PAIR_TRIES wrong codes, so nobody can guess it by messaging the bot.
 */

/** No 0/O, 1/I: easy to read off the screen and type on a phone. 32 letters, so a byte maps evenly. */
export const TELEGRAM_PAIR_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
export const TELEGRAM_PAIR_CODE_LENGTH = 8;
export const TELEGRAM_PAIR_MINUTES = 10;
export const TELEGRAM_PAIR_TRIES = 5;

export interface TelegramPairCode {
  readonly code: string;
  /** ISO time the code stops working. */
  readonly expiresAt: string;
}

export type TelegramPairAttempt = 'match' | 'wrong' | 'none';

export interface TelegramPairingOptions {
  readonly now?: () => number;
  readonly randomBytes: (n: number) => Uint8Array;
}

/** What a message holds once /start, spaces and dashes are gone, in capitals. */
function normalize(text: string): string {
  return text
    .trim()
    .replace(/^\/start(@\w+)?\s*/i, '')
    .replace(/[\s-]+/g, '')
    .toUpperCase();
}

const CODE_SHAPE = new RegExp(`^[A-Z0-9]{${TELEGRAM_PAIR_CODE_LENGTH}}$`);

export class TelegramPairing {
  readonly #now: () => number;
  readonly #random: (n: number) => Uint8Array;
  #code: string | null = null;
  #expires = 0;
  #wrong = 0;

  constructor(options: TelegramPairingOptions) {
    this.#now = options.now ?? (() => Date.now());
    this.#random = options.randomBytes;
  }

  /** A new code; any older one stops working. */
  begin(): TelegramPairCode {
    const bytes = this.#random(TELEGRAM_PAIR_CODE_LENGTH);
    let code = '';
    for (let i = 0; i < TELEGRAM_PAIR_CODE_LENGTH; i++) code += TELEGRAM_PAIR_ALPHABET[(bytes[i] ?? 0) % TELEGRAM_PAIR_ALPHABET.length];
    this.#code = code;
    this.#expires = this.#now() + TELEGRAM_PAIR_MINUTES * 60_000;
    this.#wrong = 0;
    return { code, expiresAt: new Date(this.#expires).toISOString() };
  }

  /** The code waiting to be sent, or null (none, used, too many wrong tries, or run out). */
  current(): TelegramPairCode | null {
    if (this.#code === null) return null;
    if (this.#now() > this.#expires) {
      this.cancel();
      return null;
    }
    return { code: this.#code, expiresAt: new Date(this.#expires).toISOString() };
  }

  cancel(): void {
    this.#code = null;
    this.#expires = 0;
    this.#wrong = 0;
  }

  /**
   * A message from a chat that is not paired. 'match' takes the code (it is gone after this);
   * 'wrong' is a code-shaped message that is not the code; 'none' when no code waits or the message
   * is not code-shaped. Ordinary words never count as a try.
   */
  attempt(text: string): TelegramPairAttempt {
    const waiting = this.current();
    if (waiting === null) return 'none';
    const typed = normalize(text);
    if (!CODE_SHAPE.test(typed)) return 'none';
    if (timingSafeEqual(Buffer.from(typed), Buffer.from(waiting.code))) {
      this.cancel();
      return 'match';
    }
    this.#wrong += 1;
    if (this.#wrong >= TELEGRAM_PAIR_TRIES) this.cancel();
    return 'wrong';
  }
}
