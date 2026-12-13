import { describe, expect, it } from 'vitest';
import {
  TELEGRAM_PAIR_ALPHABET,
  TELEGRAM_PAIR_CODE_LENGTH,
  TELEGRAM_PAIR_MINUTES,
  TELEGRAM_PAIR_TRIES,
  TelegramPairing,
} from '../../src/telegram/telegram-pairing.js';

function setup(bytes: number[] = [0, 1, 2, 3, 4, 5, 6, 7]) {
  let now = Date.UTC(2026, 11, 12, 9, 0, 0);
  const pairing = new TelegramPairing({ now: () => now, randomBytes: (n) => Uint8Array.from(bytes.slice(0, n)) });
  return { pairing, tick: (ms: number) => (now += ms) };
}

describe('TelegramPairing (P8-B6)', () => {
  it('makes a one-time code from the fixed alphabet that lasts ten minutes', () => {
    const { pairing } = setup([0, 1, 2, 3, 4, 5, 6, 39]);
    const { code, expiresAt } = pairing.begin();
    expect(code).toHaveLength(TELEGRAM_PAIR_CODE_LENGTH);
    expect([...code].every((c) => TELEGRAM_PAIR_ALPHABET.includes(c))).toBe(true);
    expect(code.slice(0, 7)).toBe(TELEGRAM_PAIR_ALPHABET.slice(0, 7));
    expect(code[7]).toBe(TELEGRAM_PAIR_ALPHABET[39 % 32]);
    expect(new Date(expiresAt).getTime() - Date.UTC(2026, 11, 12, 9, 0, 0)).toBe(TELEGRAM_PAIR_MINUTES * 60_000);
    expect(pairing.current()).toEqual({ code, expiresAt });
  });

  it('takes the code once, in any case, with /start, spaces or a dash', () => {
    const { pairing } = setup();
    const { code } = pairing.begin();
    expect(pairing.attempt(`/start ${code.slice(0, 4).toLowerCase()}-${code.slice(4)}`)).toBe('match');
    expect(pairing.current()).toBeNull();
    expect(pairing.attempt(code)).toBe('none');
  });

  it('answers none when no code waits, and after the code ran out', () => {
    const { pairing, tick } = setup();
    expect(pairing.attempt('ABCDEFGH')).toBe('none');
    const { code } = pairing.begin();
    tick(TELEGRAM_PAIR_MINUTES * 60_000 + 1);
    expect(pairing.current()).toBeNull();
    expect(pairing.attempt(code)).toBe('none');
  });

  it('drops the code after too many wrong tries, so it cannot be guessed', () => {
    const { pairing } = setup();
    const { code } = pairing.begin();
    for (let i = 0; i < TELEGRAM_PAIR_TRIES - 1; i++) expect(pairing.attempt('ZZZZZZZZ')).toBe('wrong');
    expect(pairing.attempt('ZZZZZZZZ')).toBe('wrong');
    expect(pairing.current()).toBeNull();
    expect(pairing.attempt(code)).toBe('none');
  });

  it('does not count ordinary words as a try', () => {
    const { pairing } = setup();
    const { code } = pairing.begin();
    for (let i = 0; i < 20; i++) expect(pairing.attempt('hello there, what is this?')).toBe('none');
    expect(pairing.attempt(code)).toBe('match');
  });

  it('a new code replaces the old one, and cancel drops it', () => {
    const { pairing } = setup();
    pairing.begin();
    const second = pairing.begin();
    expect(pairing.current()).toEqual(second);
    pairing.cancel();
    expect(pairing.current()).toBeNull();
  });
});
