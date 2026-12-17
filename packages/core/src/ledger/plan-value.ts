import type { DatabaseSync } from 'node:sqlite';
import {
  PLAN_VALUE_ACCOUNTS_MAX,
  PLAN_VALUE_ENGINE,
  PLAN_VALUE_MODELS_MAX,
  type PlanValueAccount,
  type PlanValueModel,
  type UsagePlanValueResponse,
} from '@majarra/shared';
import type { PriceBook } from './price-book.js';
import { priceParts } from './prices.js';
import { localDay } from './usage-ledger.js';

/**
 * Plan value (2026-12-17): this month's usage per account (engine) and model, each kind of token
 * at the API list price, next to what the person says the plan costs a month. It reads the same
 * daily rollup as the rest of the usage page (usage_daily), so it counts only runs Majarra made.
 * An estimate, never a bill: long-context tiers, batch discounts and taxes are not applied.
 */

const NANO = 1e9;
const toNano = (usd: number): number => Math.round(usd * NANO);
const fromNano = (nano: number): number => nano / NANO;

interface Acc {
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite: number;
}

export interface PlanValueOptions {
  readonly db: DatabaseSync;
  readonly book: Pick<PriceBook, 'lookup' | 'source'>;
  readonly now?: () => Date;
}

export class PlanValue {
  readonly #db: DatabaseSync;
  readonly #book: PlanValueOptions['book'];
  readonly #now: () => Date;

  constructor(options: PlanValueOptions) {
    this.#db = options.db;
    this.#book = options.book;
    this.#now = options.now ?? (() => new Date());
  }

  /** This local month to today, per account; accounts with a plan price typed show even unused. */
  month(): UsagePlanValueResponse {
    const now = this.#now();
    const to = localDay(now);
    const month = to.slice(0, 7);
    const from = `${month}-01`;
    const rows = this.#db
      .prepare(
        `SELECT engine, model, SUM(runs) AS runs, SUM(input_tokens) AS input, SUM(output_tokens) AS output,
                SUM(cache_read_tokens) AS cache_read, SUM(cache_write_tokens) AS cache_write, SUM(cost_usd) AS cost
         FROM usage_daily WHERE day >= ? AND day <= ? GROUP BY engine, model ORDER BY engine, model`,
      )
      .all(from, to) as {
      engine: string;
      model: string;
      runs: number;
      input: number;
      output: number;
      cache_read: number;
      cache_write: number;
      cost: number;
    }[];
    const plans = new Map(
      (
        this.#db.prepare('SELECT engine, plan_name, monthly_usd FROM plan_price ORDER BY engine').all() as {
          engine: string;
          plan_name: string | null;
          monthly_usd: number | null;
        }[]
      ).map((p) => [p.engine, p]),
    );

    const accounts = new Map<string, { runs: number; costNano: number; models: Map<string, Acc> }>();
    for (const r of rows) {
      if (!PLAN_VALUE_ENGINE.test(r.engine)) continue;
      const a = accounts.get(r.engine) ?? { runs: 0, costNano: 0, models: new Map<string, Acc>() };
      a.runs += r.runs;
      a.costNano += toNano(r.cost);
      const m = a.models.get(r.model) ?? { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 };
      m.input += r.input;
      m.output += r.output;
      m.cacheRead += r.cache_read;
      m.cacheWrite += r.cache_write;
      a.models.set(r.model, m);
      accounts.set(r.engine, a);
    }
    for (const engine of plans.keys()) {
      if (!accounts.has(engine)) accounts.set(engine, { runs: 0, costNano: 0, models: new Map() });
    }

    const out: PlanValueAccount[] = [];
    for (const [engine, a] of accounts) {
      let listNano = 0;
      let unpriced = 0;
      const models: PlanValueModel[] = [];
      for (const [model, t] of a.models) {
        const tokens = { inputTokens: t.input, outputTokens: t.output, cacheReadTokens: t.cacheRead, cacheWriteTokens: t.cacheWrite };
        const found = model === '' ? null : this.#book.lookup(model);
        if (!found) {
          unpriced += t.input + t.output + t.cacheRead + t.cacheWrite;
          models.push({ model: model.slice(0, 128), ...tokens, inputUsd: null, outputUsd: null, cacheReadUsd: null, cacheWriteUsd: null, listUsd: null, priceSource: null });
          continue;
        }
        const p = priceParts(found.price, tokens);
        const nano = toNano(p.input) + toNano(p.output) + toNano(p.cacheRead) + toNano(p.cacheWrite);
        listNano += nano;
        models.push({
          model: model.slice(0, 128),
          ...tokens,
          inputUsd: p.input,
          outputUsd: p.output,
          cacheReadUsd: p.cacheRead,
          cacheWriteUsd: p.cacheWrite,
          listUsd: fromNano(nano),
          priceSource: found.source,
        });
      }
      models.sort((x, y) => (y.listUsd ?? -1) - (x.listUsd ?? -1) || (x.model < y.model ? -1 : x.model > y.model ? 1 : 0));
      const plan = plans.get(engine);
      out.push({
        engine,
        planName: plan?.plan_name ?? null,
        monthlyUsd: plan?.monthly_usd ?? null,
        runs: a.runs,
        costUsd: fromNano(a.costNano),
        listUsd: fromNano(listNano),
        unpricedTokens: unpriced,
        models: models.slice(0, PLAN_VALUE_MODELS_MAX),
      });
    }
    out.sort((x, y) => y.listUsd - x.listUsd || (x.engine < y.engine ? -1 : 1));
    return { month, from, to, source: this.#book.source(), accounts: out.slice(0, PLAN_VALUE_ACCOUNTS_MAX) };
  }

  /** The plan's name and monthly price for one account, as typed; both null removes the row. */
  setPlan(engine: string, planName: string | null, monthlyUsd: number | null): void {
    if (!PLAN_VALUE_ENGINE.test(engine)) throw new RangeError('engine');
    if (planName === null && monthlyUsd === null) {
      this.#db.prepare('DELETE FROM plan_price WHERE engine = ?').run(engine);
      return;
    }
    this.#db
      .prepare(
        `INSERT INTO plan_price (engine, plan_name, monthly_usd, updated_at) VALUES (?, ?, ?, ?)
         ON CONFLICT(engine) DO UPDATE SET plan_name = excluded.plan_name, monthly_usd = excluded.monthly_usd, updated_at = excluded.updated_at`,
      )
      .run(engine, planName, monthlyUsd, this.#now().toISOString());
  }
}
