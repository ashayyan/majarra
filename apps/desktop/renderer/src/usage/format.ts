/**
 * Numbers, dates and the chart scale for the usage screen (P1-F3). Latin digits in both
 * languages (BRAND.md §4: Western digits by default; Jersey 10 has no others), the same
 * formatters as the header KPI (formatTokens, formatUsd) and the reply chips (formatCost).
 */
import { formatCost } from '../chat/replyMeta';
import { fillTemplate, formatTokens, formatUsd } from '../galaxy/model';
import { formatKpi } from '../KpiNumber';
import { translate, type Locale } from '../i18n';
import type { EnginePlanUnitsView, PlanUnitName, PlanUnitsView } from '../galaxy/model';
import type { MessageKey } from '../i18n';
import type { UsageDayView, UsageRunView } from './api';

export type UsageMetric = 'cost' | 'tokens';

/** A whole count in full (table cells, exact ledger tokens): 1,840. */
export function formatCount(n: number, locale: Locale): string {
  return formatKpi(n, locale) ?? '0';
}

/** A run's cost, as the reply chips write it; null when neither the result nor OTel had one. */
export function formatRunCost(usd: number | null): string | null {
  return usd === null ? null : formatCost(usd);
}

/** P3-B11: the mark in front of an estimate, so it never reads as the engine's bill. */
export const ESTIMATE_MARK = '≈';

/** A cost with the estimate mark when it is one: "≈$0.042". */
export const markEstimate = (text: string, estimated: boolean): string => (estimated ? `${ESTIMATE_MARK}${text}` : text);

/** The words for each plan unit (P3-B11). */
export const PLAN_UNIT_WORD: Readonly<Record<PlanUnitName, MessageKey>> = {
  premium_request: 'planUnitPremiumRequests',
  acu: 'planUnitAcus',
  credit: 'planUnitCredits',
};

const UNITS = new Intl.NumberFormat('en-US', { maximumFractionDigits: 2 });

/** A plan unit amount in Latin digits, to two decimals at most: 3, 0.33, 1,250. */
export const formatPlanUnits = (amount: number): string => UNITS.format(amount);

/** "Premium requests 3 · ACUs 1.5", for a run's own units. */
export function planUnitsText(units: readonly PlanUnitsView[], locale: Locale): string {
  return units.map((u) => `${translate(locale, PLAN_UNIT_WORD[u.unit])} ${formatPlanUnits(u.amount)}`).join(' · ');
}

/** Today's units, one line each: "Premium requests (copilot) 3". */
export function enginePlanUnitsLines(units: readonly EnginePlanUnitsView[], locale: Locale): string[] {
  return units.map((u) => `${translate(locale, PLAN_UNIT_WORD[u.unit])} (${u.engine}) ${formatPlanUnits(u.amount)}`);
}

/** A metric value the way the chart labels it: compact tokens, cost to the cent. */
export function formatMetric(value: number, metric: UsageMetric): string {
  return metric === 'cost' ? formatUsd(value) : formatTokens(value);
}

/** A day's cost in a tooltip or table: a fraction of a cent stays visible. */
export const formatDayCost = (usd: number): string => formatCost(usd);

const pad = (n: number) => String(n).padStart(2, '0');

/** The local day (YYYY-MM-DD) an ISO time falls on; the ledger counts a run on the day it started. */
export function localDay(iso: string): string | null {
  const at = new Date(iso);
  if (Number.isNaN(at.getTime())) return null;
  return `${at.getFullYear()}-${pad(at.getMonth() + 1)}-${pad(at.getDate())}`;
}

/** Today as a local day key. */
export const todayKey = (now: Date = new Date()): string => localDay(now.toISOString()) ?? '';

const TAG: Readonly<Record<Locale, string>> = { ar: 'ar-u-nu-latn', en: 'en-GB' };

const TIME: Record<Locale, Intl.DateTimeFormat> = {
  ar: new Intl.DateTimeFormat(TAG.ar, { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }),
  en: new Intl.DateTimeFormat(TAG.en, { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }),
};

/** A run's local start time, 24-hour: 07:05. Empty for a time that does not parse. */
export function formatRunTime(iso: string, locale: Locale): string {
  const at = new Date(iso);
  return Number.isNaN(at.getTime()) ? '' : TIME[locale].format(at);
}

const DAY_LONG: Record<Locale, Intl.DateTimeFormat> = {
  ar: new Intl.DateTimeFormat(TAG.ar, { weekday: 'long', day: 'numeric', month: 'long' }),
  en: new Intl.DateTimeFormat(TAG.en, { weekday: 'short', day: 'numeric', month: 'short' }),
};

function parseDay(day: string): Date {
  const [y, m, d] = day.split('-').map(Number);
  return new Date(y ?? 1970, (m ?? 1) - 1, d ?? 1);
}

/** A day in words: "Wed 9 Dec", «الأربعاء 9 ديسمبر». */
export function formatDayLong(day: string, locale: Locale): string {
  return DAY_LONG[locale].format(parseDay(day)).replace(/,/g, '').replace(/،/g, '');
}

/** The day of the month under a bar: 9. */
export const formatDayNumber = (day: string): string => String(parseDay(day).getDate());

/** The value a metric reads from a day. */
export const metricOf = (day: UsageDayView, metric: UsageMetric): number => (metric === 'cost' ? day.costUsd : day.tokens);

/** Round the top of the scale up to 1, 2, 2.5, 4, 5, 6 or 8 times a power of ten. */
export function niceCeil(value: number): number {
  if (!(value > 0)) return 0;
  const power = 10 ** Math.floor(Math.log10(value));
  const steps = [1, 2, 2.5, 4, 5, 6, 8, 10];
  const unit = value / power;
  // Float noise (0.6 / 0.1 = 5.999...) must not push a clean value up a step.
  const step = steps.find((s) => s >= unit - 1e-9) ?? 10;
  return Number((step * power).toPrecision(12));
}

/** One art pixel at 1x (BRAND.md §5): bar heights snap to it. */
export const ART_PIXEL = 4;

/**
 * Bar heights in CSS px for a plot `plotPx` tall, in whole art pixels. Any use at all shows at
 * least one pixel, so a cheap day never reads as an empty one.
 */
export function barHeights(values: readonly number[], plotPx: number): { max: number; heights: number[] } {
  const max = niceCeil(Math.max(0, ...values));
  if (max === 0) return { max, heights: values.map(() => 0) };
  const heights = values.map((v) => {
    if (!(v > 0)) return 0;
    const px = Math.round(((v / max) * plotPx) / ART_PIXEL) * ART_PIXEL;
    return Math.min(plotPx, Math.max(ART_PIXEL, px));
  });
  return { max, heights };
}

export interface UsageTotals {
  costUsd: number;
  tokens: number;
  runs: number;
}

/** The days added up. Cost is summed in whole nano-dollars, as the ledger does, so it stays exact. */
export function totals(days: readonly UsageDayView[]): UsageTotals {
  const nano = days.reduce((sum, d) => sum + Math.round(d.costUsd * 1e9), 0);
  return {
    costUsd: nano / 1e9,
    tokens: days.reduce((sum, d) => sum + d.tokens, 0),
    runs: days.reduce((sum, d) => sum + d.runs, 0),
  };
}

/**
 * The chart's takeaway in one or three sentences (BRAND.md §8: the aria-label states it): the
 * total, the busiest day, today.
 */
export function chartTakeaway(days: readonly UsageDayView[], metric: UsageMetric, locale: Locale, today: string): string {
  const sum = totals(days);
  const total = metric === 'cost' ? sum.costUsd : sum.tokens;
  const head = fillTemplate(translate(locale, metric === 'cost' ? 'usageTakeawayCost' : 'usageTakeawayTokens'), {
    days: String(days.length),
    total: formatMetric(total, metric),
  });
  if (!(total > 0)) return `${head} ${translate(locale, 'usageTakeawayNone')}`;
  const top = days.reduce((best, d) => (metricOf(d, metric) > metricOf(best, metric) ? d : best));
  const parts = [
    head,
    fillTemplate(translate(locale, 'usageTakeawayMost'), {
      day: formatDayLong(top.day, locale),
      value: formatMetric(metricOf(top, metric), metric),
    }),
  ];
  const now = days.find((d) => d.day === today);
  if (now) parts.push(fillTemplate(translate(locale, 'usageTakeawayToday'), { value: formatMetric(metricOf(now, metric), metric) }));
  return parts.join(' ');
}

/** Runs that started on a local day, newest first. */
export function runsOnDay(runs: readonly UsageRunView[], day: string): UsageRunView[] {
  return runs.filter((r) => localDay(r.startedAt) === day).sort((a, b) => b.startedAt.localeCompare(a.startedAt));
}

/**
 * P11-F4: a finished run's output tokens per second over its whole time, tools included; null
 * while it runs, when it did not finish, wrote nothing or took under a second.
 */
export function runSpeed(run: Pick<UsageRunView, 'startedAt' | 'endedAt' | 'status' | 'outputTokens'>): number | null {
  if (run.status !== 'done' || run.endedAt === null || run.outputTokens <= 0) return null;
  const ms = Date.parse(run.endedAt) - Date.parse(run.startedAt);
  return Number.isFinite(ms) && ms >= 1000 ? run.outputTokens / (ms / 1000) : null;
}

/** P12-O4: how this week's spend compares with the week before. */
export type WeekChange =
  | { kind: 'first' }
  | { kind: 'same' }
  | { kind: 'up'; percent: number }
  | { kind: 'down'; percent: number };

/** Within 5% either way reads as the same; nothing the week before has no percent at all. */
export function weekChange(costUsd: number, previousCostUsd: number): WeekChange {
  if (!(previousCostUsd > 0)) return { kind: 'first' };
  const ratio = (costUsd - previousCostUsd) / previousCostUsd;
  if (Math.abs(ratio) < 0.05) return { kind: 'same' };
  const percent = Math.round(Math.abs(ratio) * 100);
  return ratio > 0 ? { kind: 'up', percent } : { kind: 'down', percent };
}

/**
 * P12-O4: each bot's share of the period, in whole percent: of the cost when anything cost money,
 * else of the tokens. The shares are for the bars only, so they need not add up to exactly 100.
 */
export function botShares(rows: readonly { costUsd: number; tokens: number }[]): number[] {
  const cost = rows.reduce((s, r) => s + r.costUsd, 0);
  const tokens = rows.reduce((s, r) => s + r.tokens, 0);
  return rows.map((r) => {
    const share = cost > 0 ? r.costUsd / cost : tokens > 0 ? r.tokens / tokens : 0;
    return Math.round(share * 100);
  });
}
