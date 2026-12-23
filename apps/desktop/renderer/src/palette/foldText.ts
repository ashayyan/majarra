/**
 * Text folded for search. Bots, chats and files carry names the person typed, in any language, so a
 * name is found however it was typed: case, accents, Arabic marks and letter forms, and digits.
 */
const MARKS = /[\u0300-\u036F\u0610-\u061A\u064B-\u065F\u0670\u06D6-\u06ED\u0640]/g;
const ARABIC_DIGITS = /[\u0660-\u0669\u06F0-\u06F9]/g;

/** Alef forms, alef maqsura, taa marbuta: people type the plain letter. NFKD has already split off the hamza. */
const LETTERS: Readonly<Record<string, string>> = { ٱ: 'ا', ى: 'ي', ة: 'ه' };

export function foldText(text: string): string {
  return text
    .normalize('NFKD')
    .toLowerCase()
    .replace(MARKS, '')
    .replace(/[ٱىة]/g, (ch) => LETTERS[ch] ?? ch)
    .replace(ARABIC_DIGITS, (d) => String((d.codePointAt(0) ?? 0) & 0xf))
    .replace(/\s+/g, ' ')
    .trim();
}
