import { foldText } from './foldText';

/**
 * Palette filter (UX-5). Both sides are folded (foldText). Three kinds of match, each always above the
 * next: the words as they were typed; every word on its own, at the start of a word of the text; and
 * the letters alone, where each stretch of them begins at the start of a word ("nch" finds "New chat").
 */
const EXACT = 1000;
const WORDS = 800;
/** What a match on the other words gives away to one on the name: still more than letters alone have. */
const ALT = 500;
/** Letters alone stay under this. */
const LETTERS = 200;
/** Letters of one word the person may leave out in a row. */
const LEFT_OUT = 2;

const isWordStart = (text: string, i: number) => i === 0 || text[i - 1] === ' ';

/** The best way the letters go through the text, or null: on to the next one, a little further in the same word, or to the start of a later word. */
function letterScore(letters: string, text: string): number | null {
  let ends = new Map<number, number>([...text].flatMap((ch, i): [number, number][] => (ch === letters[0] && isWordStart(text, i) ? [[i, 5]] : [])));
  for (const ch of letters.slice(1)) {
    const next = new Map<number, number>();
    for (const [at, score] of ends) {
      for (let i = at + 1; i < text.length; i++) {
        if (text[i] !== ch) continue;
        const left = i - at - 1;
        const near = left <= LEFT_OUT && !text.slice(at, i).includes(' ');
        if (!near && !isWordStart(text, i)) continue;
        next.set(i, Math.max(next.get(i) ?? 0, score + (near ? 4 - left : 5)));
      }
    }
    ends = next;
  }
  return ends.size === 0 ? null : Math.min(LETTERS - 1, Math.max(...ends.values()));
}

/**
 * Score of `query` against `text`, higher is better; null when it does not match. An empty query
 * scores 0 for everything, so the given order holds.
 */
export function fuzzyScore(query: string, text: string): number | null {
  const words = foldText(query);
  const q = words.replace(/ /g, '');
  if (q === '') return 0;
  const t = foldText(text);

  // Earlier, at a word start and a whole word are better.
  const typed = t.indexOf(words);
  const at = typed >= 0 ? typed : t.indexOf(q);
  if (at >= 0) {
    const end = at + (typed >= 0 ? words : q).length;
    return EXACT + (at === 0 ? 200 : isWordStart(t, at) ? 100 : 0) + (isWordStart(t, at) && !/[\p{L}\p{N}]/u.test(t[end] ?? '') ? 40 : 0) - at;
  }
  if (words.includes(' ') && words.split(' ').every((w) => ` ${t}`.includes(` ${w}`))) return WORDS;
  return letterScore(q, t);
}

export interface Filterable {
  /** What the row shows. */
  label: string;
  /** Other words that also find it. Ranked below the label, and above letters alone. */
  alt: readonly string[];
  /** A bot or room inside the label. Where the query matches it, every row about it scores the same. */
  bot?: { name: string };
  /** Not in the list before something is typed. */
  whenAsked?: boolean;
}

/**
 * Rows that match, best first; ties keep the given order. Letters alone count only while nothing has
 * the words, here or (`found`) in what the caller searched itself.
 */
export function filterCommands<C extends Filterable>(items: readonly C[], query: string, found = false): C[] {
  if (foldText(query) === '') return items.filter((item) => !item.whenAsked);
  const scored: { item: C; score: number; order: number }[] = [];
  items.forEach((item, order) => {
    const bot = item.bot ? fuzzyScore(query, item.bot.name) : null;
    const label = fuzzyScore(query, item.label);
    const main = bot !== null && (bot >= LETTERS || (label ?? 0) < LETTERS) ? bot : label;
    const alts = item.alt.map((a) => fuzzyScore(query, a)).filter((s): s is number => s !== null && s >= LETTERS);
    const best = Math.max(main ?? -Infinity, ...alts.map((a) => a - ALT));
    if (best !== -Infinity) scored.push({ item, score: best, order });
  });
  const words = found || scored.some((s) => s.score >= LETTERS);
  return scored
    .filter((s) => !words || s.score >= LETTERS)
    .sort((a, b) => b.score - a.score || a.order - b.order)
    .map((s) => s.item);
}
