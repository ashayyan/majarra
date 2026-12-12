import { isApiEngine } from '@majarra/shared';

/**
 * P3-B7 / P9-B8: the light/heavy router (claude-code-router's idea of routing by task, MIT, as
 * rules only). A bot on an API engine may name a light model; a turn goes to it when it is short
 * and simple, or when the bot's budget or a spending cap is nearly spent. Everything else stays on
 * the bot's own model. A subscription CLI (Claude Code, Codex, Copilot) is never rerouted, and a
 * model the person picked for the chat is always kept.
 */

/** Longest message, in characters, that counts as short. */
export const LIGHT_ROUTE_SHORT_CHARS = 280;
/** Most lines a short message may have. */
export const LIGHT_ROUTE_SHORT_LINES = 3;
/** Share of a budget or cap spent before the run from which every turn goes light. */
export const LIGHT_ROUTE_BUDGET_SHARE = 0.8;

/** What kind of turn this is. A goal (a job's step) and a routine's firing always stay heavy. */
export type RouteTurnKind = 'chat' | 'goal' | 'routine';

/** Why a turn went to the light model. */
export type LightRouteReason = 'short' | 'budget';

export interface RouteTurnInput {
  /** The engine the turn runs on (its resolved id). */
  readonly engine: string;
  /** The bot's own model; undefined: the engine's default. */
  readonly model: string | undefined;
  /** The bot's light model; undefined: none, so nothing is rerouted. */
  readonly lightModel: string | undefined;
  /** True when the person picked a model for this chat: it is always kept. */
  readonly pinned: boolean;
  readonly kind: RouteTurnKind;
  /** The person's words for this turn. */
  readonly text: string;
  /** True when files or outside text came with the message: those stay heavy. */
  readonly attached: boolean;
  /** The highest share of a budget or cap already spent (0 to 1+); null: no limit. */
  readonly budgetShare: number | null;
}

export interface RouteTurnResult {
  /** The model the turn runs on; undefined: the engine's default. */
  readonly model: string | undefined;
  /** Set when the light model was chosen, with why. */
  readonly light: LightRouteReason | null;
}

/** Short and simple: a quick question or reply, not a block of code or a long brief. */
export function isShortTurn(text: string): boolean {
  const trimmed = text.trim();
  if (trimmed.length === 0 || trimmed.length > LIGHT_ROUTE_SHORT_CHARS) return false;
  if (trimmed.includes('```')) return false;
  return trimmed.split('\n').length <= LIGHT_ROUTE_SHORT_LINES;
}

/** The model a turn runs on. Pure: the same input always gives the same answer. */
export function routeTurn(input: RouteTurnInput): RouteTurnResult {
  const heavy: RouteTurnResult = { model: input.model, light: null };
  if (input.lightModel === undefined || input.lightModel === input.model) return heavy;
  // Never reroute a subscription CLI's traffic, whatever the bot row says.
  if (!isApiEngine(input.engine)) return heavy;
  if (input.pinned) return heavy;
  if (input.budgetShare !== null && input.budgetShare >= LIGHT_ROUTE_BUDGET_SHARE) return { model: input.lightModel, light: 'budget' };
  if (input.kind !== 'chat' || input.attached) return heavy;
  return isShortTurn(input.text) ? { model: input.lightModel, light: 'short' } : heavy;
}
