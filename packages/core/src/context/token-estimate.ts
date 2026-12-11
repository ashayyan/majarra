/**
 * Cheap token estimate with no tokenizer dependency (P2-B4, ADR 0002). It is used to keep a
 * prompt under a cap, so it errs high: real tokenizers average about 4 characters per token
 * for English prose and fewer for code, JSON and Arabic.
 *
 * - ASCII letters, digits and whitespace: one token per LATIN_CHARS_PER_TOKEN characters.
 * - ASCII punctuation and symbols (JSON quotes, braces, slashes): one per PUNCT_CHARS_PER_TOKEN.
 * - Arabic letters and marks (harakat included): one per ARABIC_CHARS_PER_TOKEN. BPE
 *   vocabularies hold far fewer Arabic merges, so Arabic text costs 2-3x English per character.
 * - Anything else (accented Latin, CJK, emoji): one token per UTF-16 unit, so an astral
 *   character such as an emoji counts 2.
 */
export const LATIN_CHARS_PER_TOKEN = 3.5;
export const PUNCT_CHARS_PER_TOKEN = 1.5;
export const ARABIC_CHARS_PER_TOKEN = 1.5;

const isArabic = (c: number): boolean =>
  (c >= 0x0600 && c <= 0x06ff) ||
  (c >= 0x0750 && c <= 0x077f) ||
  (c >= 0x08a0 && c <= 0x08ff) ||
  (c >= 0xfb50 && c <= 0xfdff) ||
  (c >= 0xfe70 && c <= 0xfeff);

const isWordAscii = (c: number): boolean =>
  (c >= 0x30 && c <= 0x39) || (c >= 0x41 && c <= 0x5a) || (c >= 0x61 && c <= 0x7a) || c === 0x20 || c === 0x0a || c === 0x09 || c === 0x0d;

/** Estimated tokens for `text`; 0 for ''. Never below the true count for ordinary text. */
export function estimateTokens(text: string): number {
  let word = 0;
  let punct = 0;
  let arabic = 0;
  let other = 0;
  for (let i = 0; i < text.length; i += 1) {
    const c = text.charCodeAt(i);
    if (c < 0x80) {
      if (isWordAscii(c)) word += 1;
      else punct += 1;
    } else if (isArabic(c)) {
      arabic += 1;
    } else {
      other += 1;
    }
  }
  return Math.ceil(word / LATIN_CHARS_PER_TOKEN + punct / PUNCT_CHARS_PER_TOKEN + arabic / ARABIC_CHARS_PER_TOKEN + other);
}
