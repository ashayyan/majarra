/**
 * A room that picks the right bot for a message (`pick: 'best'`): the message's words are matched
 * with each member's name, description and role text. No model is asked, so it costs nothing and
 * the words that decided can be shown.
 */

export interface MemberWords {
  readonly botId: string;
  readonly name: string;
  readonly description?: string;
  readonly rolePrompt?: string;
}

/** Matching words a member needs before it takes a message from the room's owner. */
const WORDS_MIN = 2;
const WORD_MIN = 3;

/** Words that say nothing about who should answer. */
const COMMON = new Set(
  `about after again against all also and any are ask answer been before being bot but can could did does each every for from get give
  had has have help her here him his how into its just know let like look make may more most much must need new not now off one only
  other our out over person please put say see she should some such take team tell than that the their them then there these they
  thing this those through too two under use very want was were what when where which while who why will with work would yes yet you your`.split(/\s+/),
);

/** A word without its common English endings: `invoices` and `invoice`, `writing` and `write` are one word. */
function stem(word: string): string {
  const cut = word.replace(/(?:ing|ed|es|e|s)$/u, '');
  return cut.length >= WORD_MIN ? cut : word;
}

/** Each word that counts, once, by its stem and as it was written. */
function wordsOf(text: string): Map<string, string> {
  const words = new Map<string, string>();
  for (const [word] of text.normalize('NFC').toLowerCase().matchAll(/[\p{L}\p{M}\p{N}]+/gu)) {
    if (word.length >= WORD_MIN && !COMMON.has(word) && !words.has(stem(word))) words.set(stem(word), word);
  }
  return words;
}

/** The one member that fits a message best, and the words of the message that decided; null when none stands out. */
export function pickMember(text: string, members: readonly MemberWords[]): { botId: string; words: string[] } | null {
  const asked = wordsOf(text);
  const ranked = members
    .map((m) => {
      const own = wordsOf([m.name, m.description ?? '', m.rolePrompt ?? ''].join('\n'));
      return { botId: m.botId, words: [...asked].flatMap(([key, word]) => (own.has(key) ? [word] : [])) };
    })
    .sort((a, b) => b.words.length - a.words.length);
  const [first, second] = ranked;
  if (first === undefined || first.words.length < WORDS_MIN || first.words.length === second?.words.length) return null;
  return first;
}
