/**
 * P11-F4: live writing speed. While a reply streams, engines rarely report tokens until the end,
 * so the live meter estimates them from the text so far and says so (≈). Once the run's usage
 * arrives, the finished reply shows the engine's own output tokens over the writing time.
 */

/** Below this much writing time a rate is noise (one burst of text), so none is shown. */
export const SPEED_MIN_MS = 500;

/**
 * About how many tokens a text is: some four Latin characters per token, and fewer for Arabic and
 * other scripts, which tokenizers split finer. An estimate, only ever shown with ≈.
 */
export function estimateTokens(text: string): number {
  let ascii = 0;
  let other = 0;
  for (const ch of text) {
    if (ch.charCodeAt(0) < 128) ascii += 1;
    else other += 1;
  }
  return Math.round(ascii / 4 + other / 2);
}

/** Tokens per second, or null when there is too little time or nothing to count. */
export function tokensPerSecond(tokens: number, ms: number): number | null {
  if (!Number.isFinite(tokens) || !Number.isFinite(ms) || tokens <= 0 || ms < SPEED_MIN_MS) return null;
  return tokens / (ms / 1000);
}

/** The live rate of a streaming reply: estimated tokens of the text so far since its first text. */
export function liveTokensPerSecond(text: string, firstTextAt: number | null, now: number): number | null {
  if (firstTextAt === null) return null;
  return tokensPerSecond(estimateTokens(text), now - firstTextAt);
}

const RATE = new Intl.NumberFormat('en-US', { maximumFractionDigits: 0 });
const RATE_SMALL = new Intl.NumberFormat('en-US', { minimumFractionDigits: 1, maximumFractionDigits: 1 });

/** Whole tokens per second, one decimal under 10. Latin digits, like the other chips. */
export function formatRate(rate: number): string {
  return rate < 10 ? RATE_SMALL.format(rate) : RATE.format(rate);
}
