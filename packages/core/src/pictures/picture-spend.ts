import { randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import type { BotBudgetSource } from '../ledger/bot-budget.js';
import type { SpendingCapSource } from '../ledger/spending-caps.js';
import type { UsageLedger } from '../ledger/usage-ledger.js';
import type { PictureMade, PictureProvider } from './picture-api.js';

export interface PictureSpendOptions {
  readonly db: DatabaseSync;
  readonly budget: Pick<BotBudgetSource, 'check'>;
  readonly caps: Pick<SpendingCapSource, 'capsFor'>;
  readonly ledger: Pick<UsageLedger, 'runChanged'>;
  readonly now?: () => Date;
}

/**
 * What pictures cost, held to the daily caps. A picture is its own line in the ledger, for the bot
 * that asked but not part of its run: the run may be on a subscription, whose spending is plan
 * limits and not money, while a picture is always money.
 */
export class PictureSpend {
  readonly #o: PictureSpendOptions;
  readonly #now: () => Date;

  constructor(options: PictureSpendOptions) {
    this.#o = options;
    this.#now = options.now ?? (() => new Date());
  }

  /** The bot answering in the chat now, else the chat's own. */
  #bot(threadId: string): string | null {
    const row = this.#o.db
      .prepare("SELECT bot_id AS bot, 0 AS n FROM run WHERE thread_id = ? AND status = 'running' UNION ALL SELECT bot_id, 1 FROM thread WHERE id = ? ORDER BY n LIMIT 1")
      .get(threadId, threadId) as { bot: string | null } | undefined;
    return row?.bot ?? null;
  }

  /** Whether the bot, or a room or routine it works in, has spent its daily cap. */
  capReached(threadId: string): boolean {
    const botId = this.#bot(threadId);
    // The run that asks has not ended, so its own cost so far is not in the day's sum yet.
    this.#o.ledger.runChanged(null);
    const own = botId === null ? null : this.#o.budget.check(botId);
    return [...(own ? [own] : []), ...this.#o.caps.capsFor({ threadId, botId })].some((c) => c.spentUsd >= c.capUsd);
  }

  record(threadId: string, provider: PictureProvider, model: string, made: PictureMade): void {
    this.#o.db
      .prepare(
        `INSERT INTO usage_event (id, run_id, bot_id, engine, model, source, input_tokens, output_tokens, cost_usd, cost_estimated, created_at)
         VALUES (?, NULL, ?, ?, ?, 'api', ?, ?, ?, ?, ?)`,
      )
      .run(randomUUID(), this.#bot(threadId), provider, model, made.inputTokens, made.outputTokens, made.costUsd, made.costUsd === null ? 0 : 1, this.#now().toISOString());
    this.#o.ledger.runChanged(null);
  }
}
