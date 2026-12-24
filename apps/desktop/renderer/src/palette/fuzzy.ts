import { foldText } from './foldText';

/**
 * Palette filter (UX-5): a small fuzzy match. Both sides are folded (foldText); then the query's letters
 * must appear in order. Runs of consecutive letters and matches at the start of a word score higher.
 */

const isWordStart = (text: string, i: number) => i === 0 || text[i - 1] === ' ';

/**
 * Score of `query` against `text`, higher is better; null when the letters are not all there in
 * order. An empty query scores 0 for everything, so the given order holds.
 */
export function fuzzyScore(query: string, text: string): number | null {
  const q = foldText(query).replace(/ /g, '');
  if (q === '') return 0;
  const t = foldText(text);

  // Exact substring beats any scattered match; earlier and at a word start is better.
  const at = t.indexOf(q);
  if (at >= 0) return 1000 + (at === 0 ? 200 : isWordStart(t, at) ? 100 : 0) - at;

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
  /** Other words that also find it. Ranked below the label. */
  alt: readonly string[];
  /** A bot or room inside the label. Where the query matches it, every row about it scores the same. */
  bot?: { name: string };
}

/** Rows that match, best first; ties keep the given order. */
export function filterCommands<C extends Filterable>(items: readonly C[], query: string): C[] {
  const scored: { item: C; score: number; order: number }[] = [];
  items.forEach((item, order) => {
    const main = (item.bot && fuzzyScore(query, item.bot.name)) ?? fuzzyScore(query, item.label);
    const alts = item.alt.map((a) => fuzzyScore(query, a)).filter((s): s is number => s !== null);
    const best = main ?? (alts.length > 0 ? Math.max(...alts) - 500 : null);
    if (best !== null) scored.push({ item, score: best, order });
  });
  return scored.sort((a, b) => b.score - a.score || a.order - b.order).map((s) => s.item);
}
