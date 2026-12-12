/**
 * P12-G1: notice what is coming and offer to take it. Two connected sources are read:
 * - the calendar: events that start in the next day;
 * - mail: unread mail from the last two days whose words name a deadline.
 * Each becomes an offer at most once (its key is remembered once it is taken or set aside). An
 * offer never acts: this module has no way to start a run, send or change anything. Only an
 * event's id, title and start and a mail's id and subject are kept; never a mail's words.
 */

export const OFFER_HORIZON_MS = 24 * 60 * 60_000;
export const OFFERS_OPEN_MAX = 10;
export const OFFER_TITLE_MAX = 120;
/** Gmail-style query for recent unread mail that names a deadline. */
export const OFFER_MAIL_QUERY =
  'is:unread newer_than:2d (deadline OR "due by" OR "due date" OR RSVP OR "please confirm" OR "by tomorrow" OR "by end of day")';

export type OfferSource = 'calendar' | 'mail';

export interface Offer {
  readonly key: string;
  readonly source: OfferSource;
  readonly title: string;
  /** When it starts (ISO), or null for a mail. */
  readonly at: string | null;
}

/** A connector tool's answer, as the bridge gives it. */
export interface OfferToolResult {
  readonly isError?: boolean;
  readonly structuredContent?: unknown;
  readonly content?: readonly { readonly type: string; readonly text?: string }[];
}

export interface OfferSources {
  /** Events between two ISO times; may return events outside them (they are filtered here). */
  readonly calendar?: (fromIso: string, toIso: string, signal: AbortSignal) => Promise<OfferToolResult>;
  /** A Gmail-style search. */
  readonly mail?: (query: string, signal: AbortSignal) => Promise<OfferToolResult>;
  /** P12-G5: a chat app's message search (Slack). */
  readonly chat?: (query: string, signal: AbortSignal) => Promise<OfferToolResult>;
  /** P12-G5: a notes app's search (Notion). */
  readonly notes?: (query: string, signal: AbortSignal) => Promise<OfferToolResult>;
}

/** Keys already taken or set aside. */
export interface OfferSeen {
  has(key: string): boolean;
  add(key: string): void;
}

export class MemoryOfferSeen implements OfferSeen {
  readonly #keys = new Set<string>();
  has(key: string): boolean {
    return this.#keys.has(key);
  }
  add(key: string): void {
    this.#keys.add(key);
  }
}

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/** One line, no control or direction characters, cut to the title limit. */
export function offerTitle(text: string): string {
  const line = text
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2066-\u2069]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return line.length > OFFER_TITLE_MAX ? `${line.slice(0, OFFER_TITLE_MAX - 1)}…` : line;
}

/** A key part: printable ASCII only, so a key is safe in settings and over IPC. */
const keyPart = (id: string): string => id.replace(/[^\x21-\x7e]/g, '').slice(0, 120);

/** The list in a tool's answer: structured content first, else JSON in its text. */
function listIn(result: OfferToolResult, keys: readonly string[]): unknown[] {
  const pick = (value: unknown): unknown[] | null => {
    if (Array.isArray(value)) return value;
    if (isRecord(value)) for (const k of keys) if (Array.isArray(value[k])) return value[k] as unknown[];
    return null;
  };
  const structured = pick(result.structuredContent);
  if (structured) return structured;
  for (const part of result.content ?? []) {
    if (part.type !== 'text' || part.text === undefined) continue;
    try {
      const found = pick(JSON.parse(part.text));
      if (found) return found;
    } catch {
      // Not JSON: nothing can be read from it safely.
    }
  }
  return [];
}

const stringOf = (record: Record<string, unknown>, keys: readonly string[]): string | undefined => {
  for (const k of keys) {
    const v = record[k];
    if (typeof v === 'string' && v.trim() !== '') return v;
    if (typeof v === 'number' && Number.isFinite(v)) return String(v);
  }
  return undefined;
};

/** A start time as ms: `start.dateTime`, `start.date` (all day), or a plain string field. */
function startOf(event: Record<string, unknown>): number | null {
  const start = event.start;
  const raw = isRecord(start)
    ? stringOf(start, ['dateTime', 'date'])
    : typeof start === 'string'
      ? start
      : stringOf(event, ['startTime', 'start_time', 'begin']);
  if (raw === undefined) return null;
  const ms = Date.parse(raw);
  return Number.isFinite(ms) ? ms : null;
}

export interface CalendarItem {
  readonly id: string;
  readonly title: string;
  readonly start: number;
}

/** Events in a calendar tool's answer: id, title and start; cancelled ones left out. */
export function readCalendarItems(result: OfferToolResult): CalendarItem[] {
  if (result.isError === true) return [];
  const out: CalendarItem[] = [];
  for (const item of listIn(result, ['items', 'events', 'results', 'data'])) {
    if (!isRecord(item) || item.status === 'cancelled') continue;
    const id = stringOf(item, ['id', 'eventId', 'event_id', 'iCalUID']);
    const title = offerTitle(stringOf(item, ['summary', 'title', 'subject', 'name']) ?? '');
    const start = startOf(item);
    if (id === undefined || title === '' || start === null) continue;
    out.push({ id, title, start });
  }
  return out;
}

export interface MailItem {
  readonly id: string;
  readonly subject: string;
}

/** Mail in a search tool's answer: id and subject only. */
export function readMailItems(result: OfferToolResult): MailItem[] {
  if (result.isError === true) return [];
  const out: MailItem[] = [];
  for (const item of listIn(result, ['threads', 'messages', 'results', 'items', 'emails'])) {
    if (!isRecord(item)) continue;
    const id = stringOf(item, ['threadId', 'thread_id', 'id', 'messageId']);
    let subject = stringOf(item, ['subject', 'title']);
    if (subject === undefined && Array.isArray(item.messages) && isRecord(item.messages[0])) subject = stringOf(item.messages[0], ['subject']);
    const title = offerTitle(subject ?? '');
    if (id === undefined || title === '') continue;
    out.push({ id, subject: title });
  }
  return out;
}

export interface ChatItem {
  /** The channel or conversation, when the answer names one. */
  readonly where: string | null;
  readonly text: string;
}

/** P12-G5: messages in a chat search's answer: where and a one-line text only. */
export function readChatItems(result: OfferToolResult): ChatItem[] {
  if (result.isError === true) return [];
  const out: ChatItem[] = [];
  for (const item of listIn(result, ['messages', 'matches', 'results', 'items'])) {
    if (!isRecord(item)) continue;
    const text = offerTitle(stringOf(item, ['text', 'message', 'preview']) ?? '');
    if (text === '') continue;
    const channel = item.channel;
    const name = isRecord(channel) ? stringOf(channel, ['name']) : typeof channel === 'string' ? channel : stringOf(item, ['channel_name', 'channelName']);
    const where = name === undefined ? null : offerTitle(name.replace(/^#/, '')) || null;
    out.push({ where, text });
  }
  return out;
}

/** P12-G5: pages in a notes search's answer: titles only. */
export function readNoteItems(result: OfferToolResult): string[] {
  if (result.isError === true) return [];
  const out: string[] = [];
  for (const item of listIn(result, ['results', 'pages', 'items', 'data'])) {
    if (!isRecord(item)) continue;
    const title = offerTitle(stringOf(item, ['title', 'name']) ?? '');
    if (title !== '') out.push(title);
  }
  return out;
}

export interface ForesightOptions {
  readonly sources: () => OfferSources;
  readonly seen: OfferSeen;
  readonly now?: () => number;
  readonly horizonMs?: number;
}

/** Looks now and then, keeps the open offers, and forgets those taken, set aside or passed. */
export class Foresight {
  readonly #options: ForesightOptions;
  #open: Offer[] = [];

  constructor(options: ForesightOptions) {
    this.#options = options;
  }

  #now(): number {
    return (this.#options.now ?? Date.now)();
  }

  /** Read the sources and add what is new. Answers the offers added by this look. Never throws. */
  async look(signal: AbortSignal = new AbortController().signal): Promise<readonly Offer[]> {
    const now = this.#now();
    let sources: OfferSources;
    try {
      sources = this.#options.sources();
    } catch {
      sources = {};
    }
    const found: Offer[] = [];
    if (sources.calendar) {
      const to = now + (this.#options.horizonMs ?? OFFER_HORIZON_MS);
      try {
        const result = await sources.calendar(new Date(now).toISOString(), new Date(to).toISOString(), signal);
        for (const e of readCalendarItems(result).sort((a, b) => a.start - b.start)) {
          if (e.start < now || e.start > to) continue;
          const at = new Date(e.start).toISOString();
          found.push({ key: `calendar:${keyPart(e.id)}@${at}`, source: 'calendar', title: e.title, at });
        }
      } catch {
        // A calendar that fails this time is tried again at the next look.
      }
    }
    if (sources.mail) {
      try {
        for (const m of readMailItems(await sources.mail(OFFER_MAIL_QUERY, signal))) {
          found.push({ key: `mail:${keyPart(m.id)}`, source: 'mail', title: m.subject, at: null });
        }
      } catch {
        // As above.
      }
    }
    this.#drop(now);
    const added: Offer[] = [];
    for (const offer of found) {
      if (offer.key.length <= 'mail:'.length || this.#options.seen.has(offer.key) || this.#open.some((o) => o.key === offer.key)) continue;
      if (this.#open.length >= OFFERS_OPEN_MAX) break;
      this.#open.push(offer);
      added.push(offer);
    }
    return added;
  }

  #drop(now: number): void {
    this.#open = this.#open.filter((o) => o.at === null || Date.parse(o.at) >= now);
  }

  /** The open offers: meetings soonest first, then mail. */
  list(): readonly Offer[] {
    this.#drop(this.#now());
    return [...this.#open].sort((a, b) => (a.at === null ? 1 : b.at === null ? -1 : a.at.localeCompare(b.at)));
  }

  /** Taken or set aside: never offered again. False when it is not open. */
  close(key: string): boolean {
    const open = this.#open.some((o) => o.key === key);
    this.#open = this.#open.filter((o) => o.key !== key);
    if (open) this.#options.seen.add(key);
    return open;
  }
}
