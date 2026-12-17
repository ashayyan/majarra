import { z } from 'zod';
import type { ModelPrice } from './prices.js';

/**
 * Plan value: reading models.dev's public price list (MIT data, github.com/anomalyco/models.dev)
 * when the person presses Refresh prices. The answer is data only: nothing in it is run, and only
 * model names and four prices each are kept, for the providers whose own API prices they are.
 *
 * The file is one object of providers, each with `models`, each model with an optional `cost` in
 * US dollars per million tokens (`input`, `output`, `cache_read`, `cache_write`). Anything else
 * in it is set aside. A model of the wrong shape is skipped; a file with too few priced models of
 * the official providers is refused as a whole, so a broken answer never replaces a good list.
 */

export const MODELS_DEV_URL = 'https://models.dev/api.json';
export const MODELS_DEV_SOURCE = 'models.dev';
/** The whole file today is a few MB; anything over this is refused before it is parsed. */
export const PRICE_LIST_MAX_BYTES = 16 * 1024 * 1024;
/** Most models kept from one list. */
export const PRICE_LIST_MAX_MODELS = 4000;
/** Fewer priced models than this from the official providers: the answer is not the list. */
export const PRICE_LIST_MIN_MODELS = 10;

/**
 * The providers whose entries are the model maker's own API list prices, in the order a name
 * found under two of them is taken. Resellers and gateways (OpenRouter, Bedrock, Vertex...) are
 * never read: their prices are not the maker's.
 */
export const OFFICIAL_PROVIDERS = Object.freeze(['anthropic', 'openai', 'google', 'xai', 'deepseek', 'mistral'] as const);

/** A model name kept as a key: lower case, plain characters, never a path or markup. */
const MODEL_KEY = /^[a-z0-9][a-z0-9._:-]{0,127}$/;

const rate = z.number().finite().min(0).max(10_000);
const costSchema = z.object({
  input: rate,
  output: rate,
  cache_read: rate.optional(),
  cache_write: rate.optional(),
});
const modelSchema = z.object({ cost: costSchema });
const providerSchema = z.object({ models: z.record(z.string(), z.unknown()) });
const documentSchema = z.record(z.string(), z.unknown());

export interface PriceList {
  /** US dollars per million tokens, by lower-case model name. */
  readonly prices: Readonly<Record<string, ModelPrice>>;
}

/** The official providers' prices in a models.dev answer, or null when it is not one. */
export function parseModelsDev(raw: unknown): PriceList | null {
  const doc = documentSchema.safeParse(raw);
  if (!doc.success || Array.isArray(raw)) return null;
  const prices: Record<string, ModelPrice> = Object.create(null) as Record<string, ModelPrice>;
  let count = 0;
  for (const providerId of OFFICIAL_PROVIDERS) {
    if (!Object.hasOwn(doc.data, providerId)) continue;
    const provider = providerSchema.safeParse(doc.data[providerId]);
    if (!provider.success) continue;
    for (const [id, entry] of Object.entries(provider.data.models)) {
      if (count >= PRICE_LIST_MAX_MODELS) break;
      const key = id.trim().toLowerCase();
      if (!MODEL_KEY.test(key) || Object.hasOwn(prices, key)) continue;
      const model = modelSchema.safeParse(entry);
      if (!model.success) continue;
      const c = model.data.cost;
      prices[key] = {
        input: c.input,
        output: c.output,
        ...(c.cache_read !== undefined && { cacheRead: c.cache_read }),
        ...(c.cache_write !== undefined && { cacheWrite: c.cache_write }),
      };
      count += 1;
    }
  }
  if (count < PRICE_LIST_MIN_MODELS) return null;
  return { prices: { ...prices } };
}
