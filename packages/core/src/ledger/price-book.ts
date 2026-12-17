import type { DatabaseSync } from 'node:sqlite';
import type { PriceChange, PriceSource } from '@majarra/shared';
import { MODELS_DEV_SOURCE, PRICE_LIST_MAX_MODELS, type PriceList } from './models-dev.js';
import { lookupPrice, PRICE_TABLE_DATE, PRICE_TABLE_SOURCE, type ModelPrice } from './prices.js';
import { PRICE_TABLE } from './price-table.js';
import { localDay } from './usage-ledger.js';

/**
 * Plan value: the list prices the usage page uses. The pinned LiteLLM copy (P5-B5) is always the
 * fallback; a list the person refreshed by hand from models.dev (kept in `price_list`, migration
 * 50) comes first for the models it names. The pinned list keeps pricing the runs' own estimates
 * (P5-B5) unchanged: this book only prices the plan value figures.
 */

export interface PriceChanges {
  readonly source: PriceSource;
  /** Prices that moved for models priced before, by name; at most `limit`. */
  readonly changes: readonly PriceChange[];
  readonly changedCount: number;
  /** Models priced now that had no price before. */
  readonly addedCount: number;
  readonly modelCount: number;
}

interface Fetched {
  readonly prices: Readonly<Record<string, ModelPrice>>;
  readonly day: string;
}

type Row = readonly [string, number, number, number | null, number | null];

const isRate = (n: unknown): n is number => typeof n === 'number' && Number.isFinite(n) && n >= 0 && n <= 10_000;

function encode(prices: Readonly<Record<string, ModelPrice>>): string {
  const rows: Row[] = Object.keys(prices)
    .sort()
    .map((k) => {
      const p = prices[k] as ModelPrice;
      return [k, p.input, p.output, p.cacheRead ?? null, p.cacheWrite ?? null];
    });
  return JSON.stringify(rows);
}

/** The stored list, checked again on the way out; anything off-shape reads as no list. */
function decode(json: string): Record<string, ModelPrice> | null {
  let rows: unknown;
  try {
    rows = JSON.parse(json);
  } catch {
    return null;
  }
  if (!Array.isArray(rows) || rows.length > PRICE_LIST_MAX_MODELS) return null;
  const out: Record<string, ModelPrice> = Object.create(null) as Record<string, ModelPrice>;
  for (const r of rows) {
    if (!Array.isArray(r) || r.length !== 5) return null;
    const [k, input, output, cacheRead, cacheWrite] = r as unknown[];
    if (typeof k !== 'string' || !/^[a-z0-9][a-z0-9._:-]{0,127}$/.test(k) || !isRate(input) || !isRate(output)) return null;
    if ((cacheRead !== null && !isRate(cacheRead)) || (cacheWrite !== null && !isRate(cacheWrite))) return null;
    out[k] = {
      input,
      output,
      ...(cacheRead !== null && { cacheRead }),
      ...(cacheWrite !== null && { cacheWrite }),
    };
  }
  return { ...out };
}

const same = (a: ModelPrice, b: ModelPrice): boolean =>
  a.input === b.input && a.output === b.output && a.cacheRead === b.cacheRead && a.cacheWrite === b.cacheWrite;

export class PriceBook {
  readonly #db: DatabaseSync;
  #fetched: Fetched | null | undefined;

  constructor(db: DatabaseSync) {
    this.#db = db;
  }

  /** The list prices come from: the refreshed one once there is one, else the pinned one. */
  source(): PriceSource {
    const f = this.#load();
    return f
      ? { kind: 'fetched', name: MODELS_DEV_SOURCE, date: f.day }
      : { kind: 'pinned', name: PRICE_TABLE_SOURCE, date: PRICE_TABLE_DATE };
  }

  /** A model's price and which list gave it, or null when neither names it. */
  lookup(model: string | null | undefined): { price: ModelPrice; source: PriceSource['kind'] } | null {
    const f = this.#load();
    const fetched = f ? lookupPrice(f.prices, model) : null;
    if (fetched) return { price: fetched, source: 'fetched' };
    const pinned = lookupPrice(PRICE_TABLE, model);
    return pinned ? { price: pinned, source: 'pinned' } : null;
  }

  /** Keep `list` as the refreshed list (one row, replaced) and say what changed. */
  replace(list: PriceList, fetchedAt: Date, limit: number): PriceChanges {
    const before = (key: string): ModelPrice | null => this.lookup(key)?.price ?? null;
    const changes: PriceChange[] = [];
    let changedCount = 0;
    let addedCount = 0;
    const keys = Object.keys(list.prices).sort();
    for (const key of keys) {
      const after = list.prices[key] as ModelPrice;
      const old = before(key);
      if (!old) addedCount += 1;
      else if (!same(old, after)) {
        changedCount += 1;
        if (changes.length < limit) changes.push({ model: key, before: { ...old }, after: { ...after } });
      }
    }
    this.#db
      .prepare(
        `INSERT INTO price_list (id, source, fetched_at, prices_json) VALUES (1, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET source = excluded.source, fetched_at = excluded.fetched_at, prices_json = excluded.prices_json`,
      )
      .run(MODELS_DEV_SOURCE, fetchedAt.toISOString(), encode(list.prices));
    this.#fetched = { prices: list.prices, day: localDay(fetchedAt) };
    return { source: this.source(), changes, changedCount, addedCount, modelCount: keys.length };
  }

  #load(): Fetched | null {
    if (this.#fetched !== undefined) return this.#fetched;
    const row = this.#db.prepare('SELECT fetched_at, prices_json FROM price_list WHERE id = 1').get() as
      | { fetched_at: string; prices_json: string }
      | undefined;
    const prices = row ? decode(row.prices_json) : null;
    const at = row ? new Date(row.fetched_at) : null;
    this.#fetched = prices && at && !Number.isNaN(at.getTime()) ? { prices, day: localDay(at) } : null;
    return this.#fetched;
  }
}
