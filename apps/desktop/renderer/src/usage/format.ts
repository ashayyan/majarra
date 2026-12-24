/**
 * Numbers, dates and the chart scale for the usage screen (P1-F3), in the same formatters as the
 * header (formatTokens, formatUsd) and the reply chips (formatCost).
 */
import { formatCost } from '../chat/replyMeta';
import { fillTemplate, formatTokens, formatUsd } from '../galaxy/model';
import { translate } from '../i18n';
import { pluralKey } from '../i18n/plural';
import type { PlanUnitName, PlanUnitsView } from '../galaxy/model';
import type { MessageKey } from '../i18n';
import type { UsageRunView, UsageSeriesDayView } from './api';
import type { DayCalendar } from './calendar';

const WHOLE = new Intl.NumberFormat('en-US', { maximumFractionDigits: 0 });

/** A whole count in full (table cells, exact ledger tokens): 1,840. What is no number counts as none. */
export function formatCount(n: number): string {
  return Number.isFinite(n) ? WHOLE.format(n) : '0';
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

/** A plan unit amount, to two decimals at most: 3, 0.33, 1,250. */
export const formatPlanUnits = (amount: number): string => UNITS.format(amount);

/** "Premium requests 3, ACUs 1.5", for a run's own units. */
export function planUnitsText(units: readonly PlanUnitsView[]): string {
  return units.map((u) => `${translate(PLAN_UNIT_WORD[u.unit])} ${formatPlanUnits(u.amount)}`).join(', ');
}

/** A day's cost in a tooltip or table: a fraction of a cent stays visible. */
export const formatDayCost = (usd: number): string => formatCost(usd);

/** To the cent, so a column lines up; less than a cent says so instead of showing $0.00. */
export const cents = (usd: number): string => (usd > 0 && usd < 0.01 ? translate('costUnderCent') : formatUsd(usd));

/** The same, marked when part of it is an estimate. "Under a cent" needs no mark. */
export const estimatedCents = (usd: number, estimated: boolean): string => (usd > 0 && usd < 0.01 ? cents(usd) : markEstimate(cents(usd), estimated));

const pad = (n: number) => String(n).padStart(2, '0');

/** The local day (YYYY-MM-DD) an ISO time falls on; the ledger counts a run on the day it started. */
export function localDay(iso: string): string | null {
  const at = new Date(iso);
  if (Number.isNaN(at.getTime())) return null;
  return `${at.getFullYear()}-${pad(at.getMonth() + 1)}-${pad(at.getDate())}`;
}

/** Today as a local day key. */
export const todayKey = (now: Date = new Date()): string => localDay(now.toISOString()) ?? '';

const TAG = 'en-GB';

const TIME = new Intl.DateTimeFormat(TAG, { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });

/** A run's local start time, 24-hour: 07:05. Empty for a time that does not parse. */
export function formatRunTime(iso: string): string {
  const at = new Date(iso);
  return Number.isNaN(at.getTime()) ? '' : TIME.format(at);
}

/** P5-F1: the same days in the Umm al-Qura calendar: "Wed 29 Jum. II". */
const HIJRI_TAG = 'en-GB-u-ca-islamic-umalqura';

const formatters = (options: Intl.DateTimeFormatOptions): Readonly<Record<DayCalendar, Intl.DateTimeFormat>> => ({
  gregory: new Intl.DateTimeFormat(TAG, options),
  hijri: new Intl.DateTimeFormat(HIJRI_TAG, options),
});

const DAY_LONG = formatters({ weekday: 'short', day: 'numeric', month: 'short' });
const DAY_SHORT = formatters({ day: 'numeric', month: 'short' });

function parseDay(day: string): Date {
  const [y, m, d] = day.split('-').map(Number);
  return new Date(y ?? 1970, (m ?? 1) - 1, d ?? 1);
}

const noCommas = (text: string): string => text.replace(/,/g, '');

/** A day in words: "Wed 9 Dec"; in Hijri "Wed 29 Jum. II". */
export function formatDayLong(day: string, calendar: DayCalendar = 'gregory'): string {
  return noCommas(DAY_LONG[calendar].format(parseDay(day)));
}

/** A day without its weekday, under the trend chart: "9 Dec". */
export function formatDayShort(day: string, calendar: DayCalendar = 'gregory'): string {
  return noCommas(DAY_SHORT[calendar].format(parseDay(day)));
}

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

/** P12-O4: how this week compares with the week before. */
export type WeekChange =
  | { kind: 'first' }
  | { kind: 'same' }
  | { kind: 'up'; percent: number }
  | { kind: 'down'; percent: number };

/** Within 5% either way reads as the same; nothing the week before has no percent at all. */
export function weekChange(now: number, before: number): WeekChange {
  if (!(before > 0)) return { kind: 'first' };
  const ratio = (now - before) / before;
  if (Math.abs(ratio) < 0.05) return { kind: 'same' };
  const percent = Math.round(Math.abs(ratio) * 100);
  return ratio > 0 ? { kind: 'up', percent } : { kind: 'down', percent };
}

/**
 * P12-O4: each bot's share of the period's tokens, in whole percent. The shares are for the bars
 * only, so they need not add up to exactly 100.
 */
export function botShares(rows: readonly { tokens: number }[]): number[] {
  const tokens = rows.reduce((s, r) => s + r.tokens, 0);
  return rows.map((r) => (tokens > 0 ? Math.round((r.tokens / tokens) * 100) : 0));
}

/* ---------- P5-F1: the trend chart ---------- */

/** What the trend chart draws per day. */
export type TrendMeasure = 'tokens' | 'cache' | 'failures';

/** A day's value for a measure; null where it has none (the cache share of a day with no input). */
export function measureOf(day: UsageSeriesDayView, measure: TrendMeasure): number | null {
  switch (measure) {
    case 'tokens':
      return day.tokens;
    case 'cache':
      return day.cacheShare;
    case 'failures':
      return day.failedRuns;
  }
}

/** A number of days as a period: "30 days". The ranges are 7, 30 and 90. */
export function periodWord(n: number): string {
  const key = pluralKey(n, { other: 'usageDaysMany' });
  return fillTemplate(translate(key), { n: String(n) });
}

/** A share as whole percent: 62%. */
export const formatShare = (share: number): string => `${Math.round(share * 100)}%`;

/**
 * P9-F1: cache read tokens over all input tokens (input + cache read + cache write), as
 * usage.series counts it per day; null with no input at all, which is never shown as 0%.
 */
export function cacheShareOf(t: { inputTokens: number; cacheReadTokens: number; cacheWriteTokens: number }): number | null {
  const prompt = t.inputTokens + t.cacheReadTokens + t.cacheWriteTokens;
  return prompt > 0 ? t.cacheReadTokens / prompt : null;
}

/** A measure's value in a table or a label: exact cost, full counts, whole percent. */
export function formatMeasure(value: number | null, measure: TrendMeasure): string {
  if (value === null) return translate('usageNoValue');
  switch (measure) {
    case 'tokens':
    case 'failures':
      return formatCount(value);
    case 'cache':
      return formatShare(value);
  }
}

/** The top of the scale: 100% for a share, else a round number above the highest day. */
export function trendMax(days: readonly UsageSeriesDayView[], measure: TrendMeasure): number {
  if (measure === 'cache') return 1;
  return niceCeil(Math.max(0, ...days.map((d) => measureOf(d, measure) ?? 0)));
}

/** The scale's ends as the axis writes them: compact tokens, cost to the cent, whole runs and percent. */
export function formatTrendAxis(value: number, measure: TrendMeasure): string {
  if (measure === 'tokens') return formatTokens(value);
  return formatMeasure(value, measure);
}

/** The share of all input tokens over the days that was read from the cache; null with no input. */
export function overallCacheShare(days: readonly UsageSeriesDayView[]): number | null {
  const read = days.reduce((s, d) => s + d.cacheReadTokens, 0);
  const all = days.reduce((s, d) => s + d.inputTokens + d.cacheReadTokens + d.cacheWriteTokens, 0);
  return all > 0 ? read / all : null;
}

/** The chart's takeaway in a sentence or two (BRAND.md §8): the period's total or share, and its top day. */
export function trendTakeaway(
  days: readonly UsageSeriesDayView[],
  measure: TrendMeasure,
  calendar: DayCalendar = 'gregory',
): string {
  const n = { period: periodWord(days.length) };
  let top: UsageSeriesDayView | null = null;
  for (const d of days) {
    const v = measureOf(d, measure) ?? 0;
    if (v > 0 && (top === null || v > (measureOf(top, measure) ?? 0))) top = d;
  }
  const most =
    top === null
      ? ''
      : ` ${fillTemplate(translate('usageTakeawayMost'), {
          day: formatDayLong(top.day, calendar),
          value: formatMeasure(measureOf(top, measure), measure),
        })}`;
  if (measure === 'cache') {
    const share = overallCacheShare(days);
    if (share === null) return fillTemplate(translate('usageTrendNone'), n);
    return fillTemplate(translate('usageTrendCache'), { ...n, share: formatShare(share) }) + most;
  }
  if (measure === 'failures') {
    const failed = days.reduce((s, d) => s + d.failedRuns, 0);
    if (failed === 0) return fillTemplate(translate('usageTrendNoFailures'), n);
    return fillTemplate(translate('usageTrendFailures'), { ...n, n: formatCount(failed) }) + most;
  }
  const total = days.reduce((s, d) => s + d.tokens, 0);
  if (!(total > 0)) return fillTemplate(translate('usageTrendNone'), n);
  return fillTemplate(translate('usageTrendTokens'), { ...n, total: formatCount(total) }) + most;
}

/** The last `count` local days, oldest first, ending on `today`. */
export function lastDays(today: string, count: number): string[] {
  const [y, m, d] = today.split('-').map(Number);
  return Array.from({ length: count }, (_, i) => {
    const at = new Date(y ?? 1970, (m ?? 1) - 1, (d ?? 1) - (count - 1 - i), 12);
    return `${at.getFullYear()}-${String(at.getMonth() + 1).padStart(2, '0')}-${String(at.getDate()).padStart(2, '0')}`;
  });
}
