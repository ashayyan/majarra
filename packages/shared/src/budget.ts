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

/**
 * P2-B7: hard spending caps, keyed by a cap scope. 'room': a room's daily cap
 * (`room.cap_daily`), spent by the foreground runs in that room's threads. 'routine': a
 * routine's cap, reserved for the scheduler (P5-B1), which supplies the routine's cap and spend
 * through the same mechanism. A cap is checked before each run and on each usage update during
 * one; a hit stops the run between steps (reason 'cap') and refuses the message's later members.
 */
export const CAP_SCOPES = ['room', 'routine'] as const;
export type CapScope = (typeof CAP_SCOPES)[number];

/** Highest daily cap a room may have, in US dollars (as a bot's daily budget). */
export const ROOM_CAP_MAX_USD = 1000;

export const ROOM_CAP_REACHED = 'ROOM_CAP_REACHED' as const;
export const ROUTINE_CAP_REACHED = 'ROUTINE_CAP_REACHED' as const;
/** The refusal code for a message whose scope is already at its cap. */
export const CAP_REACHED_CODES = Object.freeze({ room: ROOM_CAP_REACHED, routine: ROUTINE_CAP_REACHED } as const);
export type CapReachedCode = (typeof CAP_REACHED_CODES)[CapScope];

/** Which cap was hit (scope and its id: the room id for 'room'), the cap, and the spend when checked. */
export const spendingCapSchema = z.strictObject({
  scope: z.enum(CAP_SCOPES),
  scopeId: z.string().min(1).max(128),
  capUsd: usd,
  spentUsd: usd,
});
export type SpendingCapFigures = z.output<typeof spendingCapSchema>;

/** Reasons the app (not the engine or the person) stops a run: a bot's budget, or a room or routine cap. */
export const RUN_STOP_REASONS = ['budget', 'cap'] as const;

/** Why a run was stopped, on its terminal `result` event (status `cancelled`). */
export const runStopSchema = z.discriminatedUnion('reason', [
  z.strictObject({ reason: z.literal('budget'), ...botBudgetSchema.shape }),
  z.strictObject({ reason: z.literal('cap'), ...spendingCapSchema.shape }),
]);
export type RunStop = z.output<typeof runStopSchema>;
