import { foldText } from './foldText';

/**
 * Palette filter (UX-5): a small fuzzy match. Both sides are folded (foldText); then the query's letters
 * must appear in order. Runs of consecutive letters and matches at the start of a word score higher.
 */

/** From here up the query is in the text as it was typed; below, only its letters are, in order. */
const EXACT = 1000;
/** What a match on the other words gives away to one on the name: still more than any scattered match has. */
const ALT = 500;

const isWordStart = (text: string, i: number) => i === 0 || text[i - 1] === ' ';

/**
 * Score of `query` against `text`, higher is better; null when the letters are not all there in
 * order. An empty query scores 0 for everything, so the given order holds.
 */
export function fuzzyScore(query: string, text: string): number | null {
  const words = foldText(query);
  const q = words.replace(/ /g, '');
  if (q === '') return 0;
  const t = foldText(text);

  // Exact substring beats any scattered match; earlier, at a word start and a whole word are better.
  const typed = t.indexOf(words);
  const at = typed >= 0 ? typed : t.indexOf(q);
  if (at >= 0) {
    const end = at + (typed >= 0 ? words : q).length;
    return EXACT + (at === 0 ? 200 : isWordStart(t, at) ? 100 : 0) + (isWordStart(t, at) && !/[\p{L}\p{N}]/u.test(t[end] ?? '') ? 40 : 0) - at;
  }

  let score = 0;
  let run = 0;
  let from = 0;
  for (const ch of q) {
    const i = t.indexOf(ch, from);
    if (i < 0) return null;
    run = i === from && from > 0 ? run + 1 : 0;
    score += 1 + run * 3 + (isWordStart(t, i) ? 4 : 0) - Math.min(i - from, 8) * 0.25;
    from = i + 1;
  }
  return score;
}

export interface Filterable {
  /** What the row shows. */
  label: string;
  /** Other words that also find it. Ranked below the label, and above letters scattered through one. */
  alt: readonly string[];
  /** A bot or room inside the label. Where the query matches it, every row about it scores the same. */
  bot?: { name: string };
}

/** Rows that match, best first; ties keep the given order. */
export function filterCommands<C extends Filterable>(items: readonly C[], query: string): C[] {
  const scored: { item: C; score: number; order: number }[] = [];
  items.forEach((item, order) => {
    const bot = item.bot ? fuzzyScore(query, item.bot.name) : null;
    const label = fuzzyScore(query, item.label);
    const main = bot !== null && (bot >= EXACT / 2 || (label ?? 0) < EXACT / 2) ? bot : label;
    const alts = item.alt.map((a) => fuzzyScore(query, a)).filter((s): s is number => s !== null);
    const best = Math.max(main ?? -Infinity, ...alts.map((a) => a - ALT));
    if (best !== -Infinity) scored.push({ item, score: best, order });
  });
  return scored.sort((a, b) => b.score - a.score || a.order - b.order).map((s) => s.item);
}
