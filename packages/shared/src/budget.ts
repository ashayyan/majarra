import { z } from 'zod';

/**
 * P2-B5: per-bot daily budget. A bot with `budgetDaily` (USD) set may spend that much on
 * foreground runs per local day (background jobs have their own line). At or over the cap a run
 * is refused before it starts (IPC error BOT_BUDGET_REACHED, carrying these figures); a run that
 * crosses the cap mid-run is stopped between steps and its terminal `result` carries a `stop`.
 * The cap resets at local midnight, the ledger's day boundary.
 */
export const BOT_BUDGET_REACHED = 'BOT_BUDGET_REACHED' as const;

const usd = z.number().nonnegative().finite();

/** Who hit the cap, the cap, and today's spend when it was checked. */
export const botBudgetSchema = z.strictObject({
  botId: z.string().min(1).max(128),
  capUsd: usd,
  spentUsd: usd,
});
export type BotBudgetFigures = z.output<typeof botBudgetSchema>;

/** Reasons the app (not the engine or the person) stops a run. P2-B7 adds room and routine caps. */
export const RUN_STOP_REASONS = ['budget'] as const;

/** Why a run was stopped, on its terminal `result` event (status `cancelled`). */
export const runStopSchema = z.strictObject({
  reason: z.literal('budget'),
  ...botBudgetSchema.shape,
});
export type RunStop = z.output<typeof runStopSchema>;
