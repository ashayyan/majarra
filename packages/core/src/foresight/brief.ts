/**
 * P12-G4: the morning brief. Made without a model from the person's connected calendar (today's
 * meetings still to come), Gmail (recent unread mail that names a deadline) and Majarra's own jobs
 * (how many wait on the person). It only reads: nothing is sent, booked or changed.
 */
import { OFFER_MAIL_QUERY, readCalendarItems, readMailItems, type OfferSources } from './offers.js';

export const BRIEF_MEETINGS_MAX = 20;
export const BRIEF_DEADLINES_MAX = 10;

export interface BriefSettings {
  readonly enabled: boolean;
  /** Local time, HH:MM. */
  readonly time: string;
}

export const DEFAULT_BRIEF_SETTINGS: BriefSettings = Object.freeze({ enabled: false, time: '08:00' });

export interface Brief {
  readonly day: string;
  readonly madeAt: string;
  readonly meetings: readonly { readonly title: string; readonly at: string }[];
  readonly deadlines: readonly string[];
  readonly waiting: number;
  readonly calendar: boolean;
  readonly mail: boolean;
}

const pad = (n: number): string => String(n).padStart(2, '0');

/** The local day of a moment, YYYY-MM-DD. */
export const localDayOf = (at: Date): string => `${at.getFullYear()}-${pad(at.getMonth() + 1)}-${pad(at.getDate())}`;

/** Whether today's brief is due: on, the set local time reached, and none made today yet. */
export function briefDue(now: Date, settings: BriefSettings, lastDay: string | null): boolean {
  if (!settings.enabled) return false;
  const match = /^(\d{2}):(\d{2})$/.exec(settings.time);
  if (!match) return false;
  const minutes = now.getHours() * 60 + now.getMinutes();
  return minutes >= Number(match[1]) * 60 + Number(match[2]) && lastDay !== localDayOf(now);
}

export interface MorningBriefOptions {
  readonly sources: () => OfferSources;
  /** Jobs waiting on the person now. */
  readonly waiting: () => number;
  readonly now?: () => Date;
}

export class MorningBrief {
  readonly #options: MorningBriefOptions;

  constructor(options: MorningBriefOptions) {
    this.#options = options;
  }

  /** Read the sources and make today's brief. A source that fails is left out and marked unread. Never throws. */
  async make(signal: AbortSignal = new AbortController().signal): Promise<Brief> {
    const now = (this.#options.now ?? (() => new Date()))();
    const endOfDay = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 23, 59, 59, 999);
    let sources: OfferSources;
    try {
      sources = this.#options.sources();
    } catch {
      sources = {};
    }
    let meetings: { title: string; at: string }[] = [];
    let calendar = false;
    if (sources.calendar) {
      try {
        const result = await sources.calendar(now.toISOString(), endOfDay.toISOString(), signal);
        calendar = result.isError !== true;
        meetings = readCalendarItems(result)
          .filter((e) => e.start >= now.getTime() && e.start <= endOfDay.getTime())
          .sort((a, b) => a.start - b.start)
          .slice(0, BRIEF_MEETINGS_MAX)
          .map((e) => ({ title: e.title, at: new Date(e.start).toISOString() }));
      } catch {
        calendar = false;
      }
    }
    let deadlines: string[] = [];
    let mail = false;
    if (sources.mail) {
      try {
        const result = await sources.mail(OFFER_MAIL_QUERY, signal);
        mail = result.isError !== true;
        deadlines = [...new Set(readMailItems(result).map((m) => m.subject))].slice(0, BRIEF_DEADLINES_MAX);
      } catch {
        mail = false;
      }
    }
    let waiting: number;
    try {
      waiting = Math.max(0, Math.floor(this.#options.waiting()));
    } catch {
      waiting = 0;
    }
    return { day: localDayOf(now), madeAt: now.toISOString(), meetings, deadlines, waiting, calendar, mail };
  }
}

/** How many jobs wait on the person: goal-mode jobs that are blocked. */
export const WAITING_JOBS_SQL = "SELECT COUNT(*) AS n FROM goal_job WHERE status = 'blocked'";
