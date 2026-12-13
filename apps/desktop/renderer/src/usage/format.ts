/**
 * Numbers, dates and the chart scale for the usage screen (P1-F3). Latin digits in both
 * languages (BRAND.md §4: Western digits by default; Jersey 10 has no others), the same
 * formatters as the header KPI (formatTokens, formatUsd) and the reply chips (formatCost).
 */
import { formatCost } from '../chat/replyMeta';
import { fillTemplate, formatTokens, formatUsd } from '../galaxy/model';
import { formatKpi } from '../KpiNumber';
import { translate, type Locale } from '../i18n';
import { pluralKey } from '../i18n/plural';
import type { EnginePlanUnitsView, PlanUnitName, PlanUnitsView } from '../galaxy/model';
import type { MessageKey } from '../i18n';
import type { UsageDayView, UsageRunView, UsageSeriesDayView } from './api';
import type { DayCalendar } from './calendar';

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

/**
 * P5-F1: the same days in the Umm al-Qura calendar, Latin digits in both languages: «الأربعاء 29
 * جمادى الآخرة», "Wed 29 Jum. II".
 */
const HIJRI_TAG: Readonly<Record<Locale, string>> = {
  ar: 'ar-SA-u-ca-islamic-umalqura-nu-latn',
  en: 'en-GB-u-ca-islamic-umalqura',
};

type DayFormats = Readonly<Record<DayCalendar, Readonly<Record<Locale, Intl.DateTimeFormat>>>>;

const formatters = (options: Readonly<Record<Locale, Intl.DateTimeFormatOptions>>): DayFormats => ({
  gregory: {
    ar: new Intl.DateTimeFormat(TAG.ar, options.ar),
    en: new Intl.DateTimeFormat(TAG.en, options.en),
  },
  hijri: {
    ar: new Intl.DateTimeFormat(HIJRI_TAG.ar, options.ar),
    en: new Intl.DateTimeFormat(HIJRI_TAG.en, options.en),
  },
});

const DAY_LONG = formatters({
  ar: { weekday: 'long', day: 'numeric', month: 'long' },
  en: { weekday: 'short', day: 'numeric', month: 'short' },
});
const DAY_SHORT = formatters({ ar: { day: 'numeric', month: 'long' }, en: { day: 'numeric', month: 'short' } });
const DAY_NUMBER = formatters({ ar: { day: 'numeric' }, en: { day: 'numeric' } });

function parseDay(day: string): Date {
  const [y, m, d] = day.split('-').map(Number);
  return new Date(y ?? 1970, (m ?? 1) - 1, d ?? 1);
}

const noCommas = (text: string): string => text.replace(/,/g, '').replace(/،/g, '');

/** A day in words: "Wed 9 Dec", «الأربعاء 9 ديسمبر»; in Hijri "Wed 29 Jum. II", «الأربعاء 29 جمادى الآخرة». */
export function formatDayLong(day: string, locale: Locale, calendar: DayCalendar = 'gregory'): string {
  return noCommas(DAY_LONG[calendar][locale].format(parseDay(day)));
}

/** A day without its weekday, under the trend chart: "9 Dec", «29 جمادى الآخرة». */
export function formatDayShort(day: string, locale: Locale, calendar: DayCalendar = 'gregory'): string {
  return noCommas(DAY_SHORT[calendar][locale].format(parseDay(day)));
}

/** The day of the month under a bar: 9 (29 in Hijri). */
export const formatDayNumber = (day: string, calendar: DayCalendar = 'gregory'): string =>
  calendar === 'gregory' ? String(parseDay(day).getDate()) : DAY_NUMBER.hijri.en.format(parseDay(day));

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
export function chartTakeaway(
  days: readonly UsageDayView[],
  metric: UsageMetric,
  locale: Locale,
  today: string,
  calendar: DayCalendar = 'gregory',
): string {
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
      day: formatDayLong(top.day, locale, calendar),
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

/* ---------- P5-F1: the trend chart ---------- */

/** What the trend chart draws per day. */
export type TrendMeasure = 'cost' | 'tokens' | 'cache' | 'failures';

/** A day's value for a measure; null where it has none (the cache share of a day with no input). */
export function measureOf(day: UsageSeriesDayView, measure: TrendMeasure): number | null {
  switch (measure) {
    case 'cost':
      return day.costUsd;
    case 'tokens':
      return day.tokens;
    case 'cache':
      return day.cacheShare;
    case 'failures':
      return day.failedRuns;
  }
}

/** A number of days as a period: "30 days", «7 أيام», «30 يومًا» (docs/ARABIC.md §4). The range stops at 90. */
export function periodWord(n: number, locale: Locale): string {
  const key = pluralKey(locale, n, { few: 'usageDaysFew', many: 'usageDaysMany', other: 'usageDaysMany' });
  return fillTemplate(translate(locale, key), { n: String(n) });
}

/** A share as whole percent, Latin digits: 62%. */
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
export function formatMeasure(value: number | null, measure: TrendMeasure, locale: Locale): string {
  if (value === null) return translate(locale, 'usageNoValueMark');
  switch (measure) {
    case 'cost':
      return formatDayCost(value);
    case 'tokens':
    case 'failures':
      return formatCount(value, locale);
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
export function formatTrendAxis(value: number, measure: TrendMeasure, locale: Locale): string {
  if (measure === 'cost') return formatUsd(value);
  if (measure === 'tokens') return formatTokens(value);
  return formatMeasure(value, measure, locale);
}

/** The share of all input tokens over the days that was read from the cache; null with no input. */
export function overallCacheShare(days: readonly UsageSeriesDayView[]): number | null {
  const read = days.reduce((s, d) => s + d.cacheReadTokens, 0);
  const all = days.reduce((s, d) => s + d.inputTokens + d.cacheReadTokens + d.cacheWriteTokens, 0);
  return all > 0 ? read / all : null;
}

/**
 * Where each day's column stands on a plot `width` wide, oldest first. Time flows with the
 * reading direction: left to right in English, right to left in Arabic.
 */
export function trendColumns(count: number, width: number, rtl: boolean): { x: number; width: number }[] {
  if (count <= 0) return [];
  const step = width / count;
  // A gap of a fifth of the step between columns, none once they get thinner than 3 units.
  const bar = step >= 3 ? step * 0.8 : step;
  return Array.from({ length: count }, (_, i) => {
    const slot = rtl ? count - 1 - i : i;
    return { x: slot * step + (step - bar) / 2, width: bar };
  });
}

/** The chart's takeaway in a sentence or two (BRAND.md §8): the period's total or share, and its top day. */
export function trendTakeaway(
  days: readonly UsageSeriesDayView[],
  measure: TrendMeasure,
  locale: Locale,
  calendar: DayCalendar = 'gregory',
): string {
  const n = { period: periodWord(days.length, locale) };
  let top: UsageSeriesDayView | null = null;
  for (const d of days) {
    const v = measureOf(d, measure) ?? 0;
    if (v > 0 && (top === null || v > (measureOf(top, measure) ?? 0))) top = d;
  }
  const most =
    top === null
      ? ''
      : ` ${fillTemplate(translate(locale, 'usageTakeawayMost'), {
          day: formatDayLong(top.day, locale, calendar),
          value: formatMeasure(measureOf(top, measure), measure, locale),
        })}`;
  if (measure === 'cache') {
    const share = overallCacheShare(days);
    if (share === null) return fillTemplate(translate(locale, 'usageTrendNone'), n);
    return fillTemplate(translate(locale, 'usageTrendCache'), { ...n, share: formatShare(share) }) + most;
  }
  if (measure === 'failures') {
    const failed = days.reduce((s, d) => s + d.failedRuns, 0);
    if (failed === 0) return fillTemplate(translate(locale, 'usageTrendNoFailures'), n);
    return fillTemplate(translate(locale, 'usageTrendFailures'), { ...n, n: formatCount(failed, locale) }) + most;
  }
  const total =
    measure === 'cost' ? days.reduce((s, d) => s + Math.round(d.costUsd * 1e9), 0) / 1e9 : days.reduce((s, d) => s + d.tokens, 0);
  if (!(total > 0)) return fillTemplate(translate(locale, 'usageTrendNone'), n);
  const head = fillTemplate(translate(locale, measure === 'cost' ? 'usageTrendCost' : 'usageTrendTokens'), {
    ...n,
    total: measure === 'cost' ? formatDayCost(total) : formatCount(total, locale),
  });
  return head + most;
}
