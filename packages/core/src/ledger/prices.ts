import { PRICE_TABLE, PRICE_TABLE_SOURCE } from './price-table.js';

/**
 * P5-B5: what a run would cost at the provider's list prices, for runs whose engine reports no
 * money (Codex, most ACP engines). Prices come from a pinned, trimmed copy of LiteLLM's price
 * list (MIT). This is never the person's bill: a subscription engine costs them nothing per run,
 * so a list price is shown apart and never counts toward a cap or a bot's budget.
 *
 * A model is found by its own name only: case, a provider prefix ("openai/") and a date suffix
 * ("-20250929", "-2025-08-07") are set aside, and nothing else is guessed, so an unknown model
 * has no price rather than a wrong one. Long-context tiers are not applied.
 */

export interface ModelPrice {
  /** US dollars per million tokens. */
  readonly input: number;
  readonly output: number;
  /** Absent: the provider bills a cache read as a normal input token. */
  readonly cacheRead?: number;
  /** Absent: the provider bills writing the cache as a normal input token. */
  readonly cacheWrite?: number;
}

export interface PricedTokens {
  readonly inputTokens: number;
  readonly outputTokens: number;
  readonly cacheReadTokens: number;
  readonly cacheWriteTokens: number;
}

export { PRICE_TABLE_SOURCE };

const PREFIX = /^(?:openai|anthropic|google|gemini|models|xai|deepseek|mistral)\//;
/** A trailing note such as "[1m]" that names a mode, not a model. */
const SUFFIX = /\[[^\]]*\]$/;
const DATED = /-(?:\d{8}|\d{4}-\d{2}-\d{2})$/;

/** The model's list price, or null when the pinned list does not name it. */
export function priceFor(model: string | null | undefined): ModelPrice | null {
  if (typeof model !== 'string') return null;
  const name = model.trim().toLowerCase().replace(SUFFIX, '').replace(PREFIX, '');
  if (name.length === 0 || name.length > 128) return null;
  const own = (key: string): ModelPrice | null => (Object.hasOwn(PRICE_TABLE, key) ? (PRICE_TABLE[key] ?? null) : null);
  return own(name) ?? own(name.replace(DATED, ''));
}

/** Tokens at the model's list price, in US dollars; null for a model the list does not name. */
export function listPriceUsd(model: string | null | undefined, tokens: PricedTokens): number | null {
  const price = priceFor(model);
  if (!price) return null;
  const perMillion =
    tokens.inputTokens * price.input +
    tokens.outputTokens * price.output +
    tokens.cacheReadTokens * (price.cacheRead ?? price.input) +
    tokens.cacheWriteTokens * (price.cacheWrite ?? price.input);
  // Whole nano-dollars, like the ledger's own sums.
  return Math.round((perMillion / 1e6) * 1e9) / 1e9;
}
