/** An amount of money as a bot writes it: "$11.28", "€1,200". */
const AMOUNT = /[$€£]\s?\d[\d,]*(?:\.\d{1,2})?/g;
/** The price of one part or of one month is not what the person would pay. */
const PART = /^\s*(?:\/|(?:a|an|per|each|every)\b)/i;
const YEAR = /^\s*(?:\/\s?|a |an |per |each |every )(?:yr|year)\b/i;

/**
 * What a purchase costs, for the button that says yes to it; null when the text does not say it
 * plainly: no amount, several, or the price of a part. A yes never carries a guessed total.
 */
export function purchaseAmount(prepared: string | undefined): string | null {
  if (!prepared) return null;
  const found = [...prepared.matchAll(AMOUNT)].map((m) => {
    const after = prepared.slice(m.index + m[0].length);
    return { text: m[0].replace(/\s/g, ''), whole: !PART.test(after) || YEAR.test(after) };
  });
  const one = found[0];
  return one && found.every((f) => f.whole && f.text === one.text) ? one.text : null;
}
