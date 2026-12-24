/**
 * The plan limits the usage screen leads with: one entry per plan account (accounts.list), with
 * the window its tool last reported (usage.plans) and when it starts over. A plan whose tool ran
 * but has no account of its own is listed by its tool's name. Main measures; this only puts the
 * two answers side by side and picks the words.
 */
import type { AccountKind, AccountView } from '../bridge';
import { engineName } from '../bots/engineNames';
import { fillTemplate } from '../galaxy/model';
import { translate, type MessageKey } from '../i18n';
import { clockTime } from '../i18n/clock';
import type { DayCalendar } from './calendar';
import { formatDayShort, localDay } from './format';
import type { UsagePlanView } from './plans';

/** Subscriptions, judged by their plan's limits and never by money (PLAN_KINDS in shared). */
const PLAN_KINDS: readonly AccountKind[] = [
  'claude_plan',
  'codex_plan',
  'copilot',
  'devin',
  'google_plan',
  'grok_plan',
  'cursor_plan',
];
export const isPlanAccount = (a: AccountView): boolean => PLAN_KINDS.includes(a.kind);

/** From this share a plan is close to its limit, whatever limit the person set. */
export const NEAR_PERCENT = 80;

export type LimitState = 'full' | 'near' | 'room' | 'unknown' | 'signedOut';

export interface PlanLimitView {
  id: string;
  engine: string;
  /** The person's own name for the account, or the tool's name. */
  name: string;
  planName: string | null;
  state: LimitState;
  /** Whole percent used, 0 to 100; null when nothing measures it. */
  percent: number | null;
  windowMins: number | null;
  /** When the window starts over (ms since 1970); null when the tool did not say. */
  resetsAt: number | null;
  /** When the plan ran out (ms since 1970); null while it has room. */
  fullSince: number | null;
}

function limitOf(
  base: Pick<PlanLimitView, 'id' | 'engine' | 'name' | 'planName'>,
  used: { percent: number | null; resetsAt: number | null },
  report: UsagePlanView | undefined,
  limitPercent: number,
  signedOut: boolean,
  now: number,
): PlanLimitView {
  const full = report?.full === true || (used.percent !== null && used.percent >= 100);
  // A window that has started over since says nothing about now.
  const current = full || used.resetsAt === null || used.resetsAt > now;
  const percent = full ? 100 : current && used.percent !== null ? Math.min(100, Math.round(used.percent)) : null;
  const resetsAt = full ? (report?.limitedUntil ?? used.resetsAt) : current ? used.resetsAt : null;
  const state: LimitState = signedOut
    ? 'signedOut'
    : full
      ? 'full'
      : percent === null
        ? 'unknown'
        : percent >= Math.min(NEAR_PERCENT, limitPercent)
          ? 'near'
          : 'room';
  return {
    ...base,
    state,
    percent,
    windowMins: report?.windowMins ?? null,
    resetsAt: resetsAt !== null && resetsAt > now ? resetsAt : null,
    fullSince: full ? (report?.limitedAt ?? null) : null,
  };
}

/** Every plan, in the person's own account order, then tools that reported a plan with no account. */
export function planLimits(accounts: readonly AccountView[], plans: readonly UsagePlanView[], now: number): PlanLimitView[] {
  const mine = accounts.filter(isPlanAccount);
  const own = mine.map((a) => {
    // usage.plans reads the tool's own sign-in, so a second profile of the same tool has no report there.
    const report = a.ownProfile ? undefined : plans.find((p) => p.engine === a.engine);
    const used =
      a.usage.percent === null && report
        ? { percent: report.usedPercent, resetsAt: report.resetsAt }
        : { percent: a.usage.percent, resetsAt: a.usage.resetsAt ?? report?.resetsAt ?? null };
    return limitOf(
      { id: a.accountId, engine: a.engine, name: a.label, planName: a.planName },
      used,
      report,
      a.limitPercent,
      a.needsSignIn,
      now,
    );
  });
  const rest = plans
    .filter((p) => !mine.some((a) => a.engine === p.engine && !a.ownProfile))
    .map((p) =>
      limitOf(
        { id: p.engine, engine: p.engine, name: engineName(p.engine), planName: null },
        { percent: p.usedPercent, resetsAt: p.resetsAt },
        p,
        100,
        false,
        now,
      ),
    );
  return [...own, ...rest];
}

const DAY_MIN = 24 * 60;

/** The window in words: "5 hours", "Week", "Month"; what a tool did not name is "This window". */
export function windowName(mins: number | null): string {
  if (mins === null) return translate('usageWindowThis');
  if (mins === 7 * DAY_MIN) return translate('usageWindowWeek');
  if (mins >= 28 * DAY_MIN && mins <= 31 * DAY_MIN) return translate('usageWindowMonth');
  if (mins === DAY_MIN) return translate('usageWindowDay');
  if (mins % 60 === 0 && mins < DAY_MIN) return fillTemplate(translate('usageWindowHours'), { n: String(mins / 60) });
  return translate('usageWindowThis');
}

const WEEKDAY = new Intl.DateTimeFormat('en-GB', { weekday: 'long' });

/** A moment soon: "6:40 PM" today, "Friday" this week, "1 Jan" later. */
export function formatMoment(ms: number, now: number, calendar: DayCalendar = 'gregory'): string {
  const at = new Date(ms).toISOString();
  const day = localDay(at) ?? '';
  if (day === localDay(new Date(now).toISOString())) return clockTime(ms);
  if (ms > now && ms - now < 6 * DAY_MIN * 60_000) return WEEKDAY.format(new Date(ms));
  return formatDayShort(day, calendar);
}

/** What stands beside a plan's bar. */
export function limitText(limit: PlanLimitView, now: number, calendar: DayCalendar = 'gregory'): string {
  const at = limit.resetsAt === null ? null : formatMoment(limit.resetsAt, now, calendar);
  if (limit.state === 'signedOut') return translate('usageLimitSignedOut');
  if (limit.state === 'full') {
    if (at !== null) return fillTemplate(translate('usageLimitFullUntil'), { at });
    return limit.fullSince === null
      ? translate('usageLimitFull')
      : fillTemplate(translate('usageLimitFullSince'), { at: formatMoment(limit.fullSince, now, calendar) });
  }
  if (limit.percent === null) return translate('usageLimitUnknown');
  const percent = String(limit.percent);
  return at === null
    ? fillTemplate(translate('usageLimitUsed'), { percent })
    : fillTemplate(translate('usageLimitUsedResets'), { percent, at });
}

export interface LimitLead {
  title: string;
  line: string;
}

/** The screen's one sentence, and the line under it. */
export function limitLead(limits: readonly PlanLimitView[], now: number, calendar: DayCalendar = 'gregory'): LimitLead {
  const say = (key: MessageKey, values: Readonly<Record<string, string>> = {}) => fillTemplate(translate(key), values);
  if (limits.length === 0) return { title: say('usageLeadNone'), line: say('usageLeadNoneLine') };
  const known = limits.filter((l) => l.percent !== null && l.state !== 'signedOut');
  const full = known.filter((l) => l.state === 'full');
  const open = known.filter((l) => l.state !== 'full').sort((a, b) => (b.percent ?? 0) - (a.percent ?? 0));
  const soonest = full.filter((l) => l.resetsAt !== null).sort((a, b) => (a.resetsAt ?? 0) - (b.resetsAt ?? 0))[0];
  const until = soonest?.resetsAt == null ? null : formatMoment(soonest.resetsAt, now, calendar);
  const fullest = open[0];
  const line = (l: PlanLimitView): string => {
    const at = l.resetsAt === null ? null : formatMoment(l.resetsAt, now, calendar);
    return at === null
      ? say('usageLeadUsed', { plan: l.name, percent: String(l.percent) })
      : say('usageLeadUsedResets', { plan: l.name, percent: String(l.percent), at });
  };

  if (known.length === 0) return { title: say('usageLeadUnknown'), line: say('usageLeadUnknownLine') };
  if (full.length > 0) {
    const first = full[0] as PlanLimitView;
    const title =
      full.length === limits.length && limits.length > 1
        ? until === null
          ? say('usageLeadAllFull')
          : say('usageLeadAllFullUntil', { at: until })
        : full.length > 1
          ? say('usageLeadSomeFull', { n: String(full.length) })
          : until === null
            ? say('usageLeadFull', { plan: first.name })
            : say('usageLeadFullUntil', { plan: first.name, at: until });
    // The plan with the most room left is the one to say.
    const roomiest = open.at(-1);
    return { title, line: roomiest ? say('usageLeadStillRoom', { plan: roomiest.name, percent: String(roomiest.percent) }) : say('usageLeadWait') };
  }
  if (fullest?.state === 'near') return { title: say('usageLeadNear', { plan: fullest.name }), line: line(fullest) };
  return {
    title: known.length === 1 && fullest ? say('usageLeadRoomOne', { plan: fullest.name }) : say('usageLeadRoom'),
    line: fullest ? line(fullest) : '',
  };
}
