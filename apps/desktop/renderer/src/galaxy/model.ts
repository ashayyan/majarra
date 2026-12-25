/**
 * Galaxy view-model for the shell (UX-1, docs/UX.md §2): you are the Sun, bots are planets,
 * rooms are constellations, and today's usage sits in the header.
 *
 * Bots, rooms and usage totals do not exist in main yet (Phase 2), so the shell takes this
 * typed model as a prop. The default is empty; the plain Vite dev page passes SAMPLE_GALAXY
 * from mockBridge. When the backend lands, a bridge reader fills the same shape.
 */
import { BOT_AVATARS } from '../bridge';
import type { MessageKey } from '../i18n';
import { pluralKey } from '../i18n/plural';
import type { PlanetColor } from '../planets/looks';

export type BotState = 'idle' | 'thinking' | 'waiting' | 'limit' | 'paused' | 'error';

/** The one word for each state, wherever a bot or its chat shows how it stands. */
export const STATE_WORD: Readonly<Record<BotState, MessageKey>> = {
  idle: 'botStateIdle',
  thinking: 'botStateThinking',
  waiting: 'botStateWaiting',
  limit: 'botStateLimit',
  paused: 'botStatePaused',
  error: 'botStateError',
};

/** What a bot waits for the person to do. */
export type Wait = 'approval' | 'question' | 'signIn' | 'plan';

export interface BotView {
  id: string;
  /** The name the person gave the bot. User data: shown as is, never translated. */
  name: string;
  /** Fixed per bot, so filters never repaint it (BRAND.md §3). */
  color: PlanetColor;
  state: BotState;
  /** While it waits: for what. */
  wait?: Wait;
  /** Helpers at work on parts it handed them: its planet shows one moon for each. */
  helpers?: number;
}

export interface RoomView {
  id: string;
  name: string;
  /** Bots in the room, in the order the room lists them. */
  botIds: readonly string[];
}

/** Mirrors PLAN_UNITS (P3-B11): plan units an engine reports instead of dollars. */
export const PLAN_UNIT_NAMES = Object.freeze(['premium_request', 'acu', 'credit'] as const);
export type PlanUnitName = (typeof PLAN_UNIT_NAMES)[number];

export interface PlanUnitsView {
  unit: PlanUnitName;
  amount: number;
}

export interface EnginePlanUnitsView extends PlanUnitsView {
  engine: string;
}

export interface TodayUsage {
  tokens: number;
  costUsd: number;
  /** Daily spending cap in US dollars; null when the person set none. */
  capUsd: number | null;
  /** P3-B11: part of costUsd is an estimate, so it shows as approximate. Absent from older mains. */
  costEstimated?: boolean;
  /** P3-B11: today's runs that reported no cost; costUsd leaves them out. */
  uncostedRuns?: number;
  /** P3-B11: plan units used today, per engine. */
  planUnits?: readonly EnginePlanUnitsView[];
  /** P5-B5: today's uncosted runs at their models' list prices; never part of costUsd. */
  listPriceUsd?: number;
  listPricedRuns?: number;
}

export interface GalaxyView {
  bots: readonly BotView[];
  rooms: readonly RoomView[];
  today: TodayUsage;
}

export const EMPTY_GALAXY: GalaxyView = Object.freeze({
  bots: Object.freeze([]) as readonly BotView[],
  rooms: Object.freeze([]) as readonly RoomView[],
  today: Object.freeze({ tokens: 0, costUsd: 0, capUsd: null }),
});

/** Planet colour for the n-th bot, in the order of BOT_AVATARS. */
export function planetColorFor(index: number): PlanetColor {
  const n = BOT_AVATARS.length;
  return BOT_AVATARS[((index % n) + n) % n] ?? 'sky';
}

/** "2 helpers", said wherever a planet shows them as moons; null while there are none. */
export function helperWords(bot: Pick<BotView, 'helpers'>, t: (key: MessageKey) => string): string | null {
  const n = bot.helpers ?? 0;
  return n === 0 ? null : fillTemplate(t(pluralKey(n, { one: 'galaxyHelpersOne', other: 'galaxyHelpersOther' })), { n: String(n) });
}

export function roomMembers(room: RoomView, bots: readonly BotView[]): BotView[] {
  const byId = new Map(bots.map((b) => [b.id, b]));
  return room.botIds.flatMap((id) => {
    const bot = byId.get(id);
    return bot ? [bot] : [];
  });
}

const TOKENS = new Intl.NumberFormat('en-US', { notation: 'compact', maximumFractionDigits: 1 });
const USD = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', minimumFractionDigits: 2 });

const finite = (n: number) => (Number.isFinite(n) ? n : 0);

export const formatTokens = (n: number) => TOKENS.format(finite(n));
export const formatUsd = (n: number) => USD.format(finite(n));

/** Cells in the header budget bar. */
export const BUDGET_CELLS = 10;
/** From this share of the cap the bar turns ember and says so (UX.md §1.2). */
export const NEAR_CAP = 0.8;

export interface BudgetUse {
  /** Whole percent of the cap used, 0-100. */
  percent: number;
  /** Lit cells out of BUDGET_CELLS; at least one once anything is spent. */
  cells: number;
  nearCap: boolean;
}

export function budgetUse(today: TodayUsage): BudgetUse | null {
  if (today.capUsd === null) return null;
  const spent = Math.max(0, finite(today.costUsd));
  const share = today.capUsd > 0 ? Math.min(1, spent / today.capUsd) : 1;
  const cells = spent > 0 || share >= 1 ? Math.max(1, Math.round(share * BUDGET_CELLS)) : 0;
  return { percent: Math.round(share * 100), cells, nearCap: share >= NEAR_CAP };
}

/** Fill {name} slots in a translated message. Unknown slots stay as written. */
export function fillTemplate(template: string, values: Readonly<Record<string, string>>): string {
  return template.replace(/\{(\w+)\}/g, (slot, name: string) => values[name] ?? slot);
}
