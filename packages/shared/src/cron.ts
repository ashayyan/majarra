/**
 * P5-B1: the 5-field cron grammar a routine schedule may use, parsed without dependencies so the
 * IPC schema and the scheduler share one definition.
 *
 *   minute (0-59)  hour (0-23)  day-of-month (1-31)  month (1-12 or jan-dec)  day-of-week (0-7 or sun-sat; 0 and 7 are Sunday)
 *
 * Each field is `*`, a value, a range `a-b`, any of those with a step `/n` (`*` + step starts at
 * the field's minimum, a single value + step runs to its maximum), or a comma list of them. As in
 * Vixie cron, when both day-of-month and day-of-week are restricted a day matching either runs.
 * No `@daily`-style macros, no seconds, no `L`/`W`/`#`. An expression that can never fire (31 Feb)
 * is refused.
 */

export interface CronFields {
  readonly minutes: readonly number[];
  readonly hours: readonly number[];
  readonly days: readonly number[];
  readonly months: readonly number[];
  /** 0 = Sunday … 6 = Saturday. */
  readonly weekdays: readonly number[];
  /** Day-of-month field was `*` (or `*` + step 1). */
  readonly anyDay: boolean;
  /** Day-of-week field was `*` (or `*` + step 1). */
  readonly anyWeekday: boolean;
}

/** Longest expression accepted, in characters. */
export const CRON_MAX_LENGTH = 100;

const MONTH_NAMES = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const DAY_NAMES = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];
/** Longest month, leap years included, so `29 2` is allowed. */
const MONTH_DAYS = [31, 29, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];

interface FieldSpec {
  min: number;
  max: number;
  names?: readonly string[];
  /** First name's value (months start at 1, weekdays at 0). */
  nameBase?: number;
}

const FIELDS: readonly FieldSpec[] = [
  { min: 0, max: 59 },
  { min: 0, max: 23 },
  { min: 1, max: 31 },
  { min: 1, max: 12, names: MONTH_NAMES, nameBase: 1 },
  { min: 0, max: 7, names: DAY_NAMES, nameBase: 0 },
];

function value(token: string, spec: FieldSpec): number | null {
  if (/^\d{1,2}$/.test(token)) {
    const n = Number(token);
    return n >= spec.min && n <= spec.max ? n : null;
  }
  const i = spec.names?.indexOf(token.toLowerCase()) ?? -1;
  return i >= 0 ? i + (spec.nameBase ?? 0) : null;
}

/** One field: the sorted values, and whether it was a bare wildcard. Null when malformed. */
function field(text: string, spec: FieldSpec): { values: number[]; any: boolean } | null {
  const out = new Set<number>();
  let any = false;
  for (const part of text.split(',')) {
    const m = /^([^/]+)(?:\/(\d{1,2}))?$/.exec(part);
    if (!m) return null;
    const [, base = '', stepText] = m;
    const step = stepText === undefined ? 1 : Number(stepText);
    if (step < 1) return null;
    let from: number;
    let to: number;
    if (base === '*') {
      from = spec.min;
      to = spec.max;
      if (step === 1 && text === '*') any = true;
    } else if (base.includes('-')) {
      const bounds = base.split('-');
      if (bounds.length !== 2) return null;
      const a = value(bounds[0] ?? '', spec);
      const b = value(bounds[1] ?? '', spec);
      if (a === null || b === null || a > b) return null;
      from = a;
      to = b;
    } else {
      const v = value(base, spec);
      if (v === null) return null;
      from = v;
      to = stepText === undefined ? v : spec.max;
    }
    for (let v = from; v <= to; v += step) out.add(v);
  }
  return { values: [...out].sort((a, b) => a - b), any };
}

/** Parse a 5-field expression; null when it is malformed or can never fire. Never throws. */
export function parseCron(expr: string): CronFields | null {
  if (typeof expr !== 'string' || expr.length > CRON_MAX_LENGTH) return null;
  const parts = expr.trim().split(/\s+/);
  if (parts.length !== 5) return null;
  const parsed = parts.map((p, i) => field(p, FIELDS[i] as FieldSpec));
  const [minutes, hours, days, months, weekdays] = parsed;
  if (!minutes || !hours || !days || !months || !weekdays) return null;
  const dow = [...new Set(weekdays.values.map((d) => d % 7))].sort((a, b) => a - b);
  // Days only (weekday `*`): some chosen day must exist in some chosen month.
  if (!days.any && weekdays.any && !months.values.some((m) => days.values.some((d) => d <= (MONTH_DAYS[m - 1] ?? 0)))) {
    return null;
  }
  return {
    minutes: minutes.values,
    hours: hours.values,
    days: days.values,
    months: months.values,
    weekdays: dow,
    anyDay: days.any,
    anyWeekday: weekdays.any,
  };
}

export function isCronExpression(expr: unknown): expr is string {
  return typeof expr === 'string' && parseCron(expr) !== null;
}
