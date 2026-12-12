/**
 * P12-G4: the morning brief. Made without a model from the person's connected calendar (today's
 * meetings still to come), Gmail (recent unread mail that names a deadline) and Majarra's own jobs
 * (how many wait on the person). It only reads: nothing is sent, booked or changed.
 *
 * P12-G5, chief of staff: it also reads Slack (messages sent to the person) and Notion (pages with
 * action items), and puts up to three things first, in a fixed order with no model: jobs waiting on
 * the person, a meeting within two hours, the first deadline, the first message, the first note.
 */
import { OFFER_MAIL_QUERY, readCalendarItems, readChatItems, readMailItems, readNoteItems, type OfferSources } from './offers.js';

export const BRIEF_MEETINGS_MAX = 20;
export const BRIEF_DEADLINES_MAX = 10;
export const BRIEF_MESSAGES_MAX = 10;
export const BRIEF_NOTES_MAX = 10;
export const BRIEF_FIRST_MAX = 3;
/** A meeting this close is put first. */
export const BRIEF_SOON_MS = 2 * 60 * 60_000;
/** Slack's search for messages sent to the person. */
export const BRIEF_CHAT_QUERY = 'to:me';
/** Notion's search for pages that list action items. */
export const BRIEF_NOTES_QUERY = 'action items';

export type BriefFirstKind = 'waiting' | 'meeting' | 'deadline' | 'message' | 'note';

export interface BriefFirst {
  readonly kind: BriefFirstKind;
  /** The meeting, mail, message or note; null for jobs waiting (the count says it). */
  readonly title: string | null;
  /** When a meeting starts. */
  readonly at: string | null;
}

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
  readonly messages: readonly { readonly where: string | null; readonly text: string }[];
  readonly notes: readonly string[];
  /** What to look at first, at most three. */
  readonly first: readonly BriefFirst[];
  readonly calendar: boolean;
  readonly mail: boolean;
  readonly chat: boolean;
  readonly notebook: boolean;
}

/** P12-G5: what to look at first, in a fixed order. */
export function briefFirst(
  brief: Pick<Brief, 'waiting' | 'meetings' | 'deadlines' | 'messages' | 'notes'>,
  now: Date,
): BriefFirst[] {
  const out: BriefFirst[] = [];
  if (brief.waiting > 0) out.push({ kind: 'waiting', title: null, at: null });
  const soon = brief.meetings.find((m) => Date.parse(m.at) - now.getTime() <= BRIEF_SOON_MS);
  if (soon) out.push({ kind: 'meeting', title: soon.title, at: soon.at });
  const deadline = brief.deadlines[0];
  if (deadline !== undefined) out.push({ kind: 'deadline', title: deadline, at: null });
  const message = brief.messages[0];
  if (message) out.push({ kind: 'message', title: message.text, at: null });
  const note = brief.notes[0];
  if (note !== undefined) out.push({ kind: 'note', title: note, at: null });
  return out.slice(0, BRIEF_FIRST_MAX);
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
    let messages: { where: string | null; text: string }[] = [];
    let chat = false;
    if (sources.chat) {
      try {
        const result = await sources.chat(BRIEF_CHAT_QUERY, signal);
        chat = result.isError !== true;
        const seen = new Set<string>();
        messages = readChatItems(result)
          .filter((m) => !seen.has(m.text) && seen.add(m.text))
          .slice(0, BRIEF_MESSAGES_MAX);
      } catch {
        chat = false;
      }
    }
    let notes: string[] = [];
    let notebook = false;
    if (sources.notes) {
      try {
        const result = await sources.notes(BRIEF_NOTES_QUERY, signal);
        notebook = result.isError !== true;
        notes = [...new Set(readNoteItems(result))].slice(0, BRIEF_NOTES_MAX);
      } catch {
        notebook = false;
      }
    }
    let waiting: number;
    try {
      waiting = Math.max(0, Math.floor(this.#options.waiting()));
    } catch {
      waiting = 0;
    }
    const first = briefFirst({ waiting, meetings, deadlines, messages, notes }, now);
    return { day: localDayOf(now), madeAt: now.toISOString(), meetings, deadlines, waiting, messages, notes, first, calendar, mail, chat, notebook };
  }
}

/** How many jobs wait on the person: goal-mode jobs that are blocked. */
export const WAITING_JOBS_SQL = "SELECT COUNT(*) AS n FROM goal_job WHERE status = 'blocked'";
