import path from 'node:path';
import type { Foresight, Offer, OfferSeen, OfferSources, OfferToolResult } from '@majarra/core';
import type { Locale } from '@majarra/shared';
import { alertGoal, type JobAlert } from './job-alerts.js';
import { SETTINGS_FILE_NAME, readSettingsFile, writeSettingsKey } from './locale.js';
import { MAIL_SEARCH } from './wait-sources.js';

/**
 * P12-G1: every half hour Majarra reads the person's connected calendar (the next day) and Gmail
 * (unread mail from two days that names a deadline) and offers to take what is coming. A new
 * offer is told once with a desktop notification; the window lists the open ones. Nothing runs:
 * taking an offer only puts a draft in a new chat. Taken and set-aside offers are remembered in
 * settings.json so they are not offered again.
 */

const SEEN_KEY = 'offers';
export const OFFER_MEMORY = 500;
export const OFFERS_EVERY_MS = 30 * 60_000;

export function openOfferSeen(dataDir: string): OfferSeen {
  const file = path.join(dataDir, SETTINGS_FILE_NAME);
  const saved = readSettingsFile(file)?.[SEEN_KEY];
  const list =
    typeof saved === 'object' && saved !== null && Array.isArray((saved as { seen?: unknown }).seen)
      ? (saved as { seen: unknown[] }).seen.filter((k): k is string => typeof k === 'string').slice(-OFFER_MEMORY)
      : [];
  const keys = new Set(list);
  return {
    has: (key) => keys.has(key),
    add(key) {
      keys.delete(key);
      keys.add(key);
      while (keys.size > OFFER_MEMORY) keys.delete(keys.values().next().value as string);
      writeSettingsKey(dataDir, file, SEEN_KEY, { seen: [...keys] });
    },
  };
}

/** A calendar app's list tool, as the connector bridge names it (`<app>__<tool>`). */
export const CALENDAR_LIST = /^[a-z0-9_]*calendar[a-z0-9_]*__(list_events|events_list|search_events|get_events)$/i;

/** The time-range argument names a calendar tool takes, in the order tried. */
const RANGE_ARGS: readonly (readonly [string, string])[] = [
  ['timeMin', 'timeMax'],
  ['time_min', 'time_max'],
  ['startTime', 'endTime'],
  ['start_time', 'end_time'],
  ['start', 'end'],
];

export interface OfferTools {
  list(): Promise<readonly { readonly name: string; readonly inputSchema?: Readonly<Record<string, unknown>> }[]>;
  call(name: string, args: Readonly<Record<string, unknown>>, signal?: AbortSignal): Promise<{ readonly text: string; readonly isError: boolean }>;
}

/** The bridge puts a line about untrusted data first; the tool's own answer follows it. */
function answer(result: { readonly text: string; readonly isError: boolean }): OfferToolResult {
  const cut = result.text.indexOf('\n\n');
  return { isError: result.isError, content: [{ type: 'text', text: cut === -1 ? result.text : result.text.slice(cut + 2) }] };
}

/** The range arguments a tool's schema names, or none (the tool then lists upcoming events). */
export function rangeArgs(schema: Readonly<Record<string, unknown>> | undefined, from: string, to: string): Record<string, string> {
  const props = schema && typeof schema.properties === 'object' && schema.properties !== null ? (schema.properties as Record<string, unknown>) : {};
  const pair = RANGE_ARGS.find(([a, b]) => a in props && b in props);
  return pair ? { [pair[0]]: from, [pair[1]]: to } : {};
}

/** P12-G5: Slack's message search and Notion's search, as the connector bridge names them. */
export const CHAT_SEARCH = /^slack[a-z0-9_]*__(search_messages|slack_search_public|slack_search_public_and_private|search_public)$/i;
export const NOTES_SEARCH = /^notion[a-z0-9_]*__(notion-search|notion_search|search)$/i;

export interface ConnectedSources {
  readonly calendar: boolean;
  readonly mail: boolean;
  readonly chat?: boolean;
  readonly notes?: boolean;
}

/** The sources connected now: a calendar app with a list tool, Gmail's search, and Slack's and Notion's (P12-G5). */
export function connectedOfferSources(tools: OfferTools, connected: () => ConnectedSources): OfferSources {
  const now = connected();
  return {
    ...(now.calendar && {
      calendar: async (from: string, to: string, signal: AbortSignal) => {
        const tool = (await tools.list()).find((t) => CALENDAR_LIST.test(t.name));
        if (!tool) throw new Error('No calendar list tool is connected');
        return answer(await tools.call(tool.name, rangeArgs(tool.inputSchema, from, to), signal));
      },
    }),
    ...(now.mail && {
      mail: async (query: string, signal: AbortSignal) => {
        const tool = (await tools.list()).find((t) => MAIL_SEARCH.test(t.name));
        if (!tool) throw new Error('No mail search tool is connected');
        return answer(await tools.call(tool.name, { query }, signal));
      },
    }),
    ...(now.chat === true && {
      chat: async (query: string, signal: AbortSignal) => {
        const tool = (await tools.list()).find((t) => CHAT_SEARCH.test(t.name));
        if (!tool) throw new Error('No chat search tool is connected');
        return answer(await tools.call(tool.name, { query }, signal));
      },
    }),
    ...(now.notes === true && {
      notes: async (query: string, signal: AbortSignal) => {
        const tool = (await tools.list()).find((t) => NOTES_SEARCH.test(t.name));
        if (!tool) throw new Error('No notes search tool is connected');
        return answer(await tools.call(tool.name, { query }, signal));
      },
    }),
  };
}

/** P12-G5: whether Slack or Notion is connected now. */
export const chatConnected = (connections: readonly { readonly name: string; readonly status: string }[]): boolean =>
  connections.some((c) => c.status === 'connected' && /slack/i.test(c.name));
export const notesConnected = (connections: readonly { readonly name: string; readonly status: string }[]): boolean =>
  connections.some((c) => c.status === 'connected' && /notion/i.test(c.name));

/** Whether a calendar app is connected now. */
export const calendarConnected = (connections: readonly { readonly name: string; readonly status: string }[]): boolean =>
  connections.some((c) => c.status === 'connected' && /calendar/i.test(c.name));

const WORDS: Readonly<Record<Locale, Readonly<Record<Offer['source'], string>>>> = Object.freeze({
  en: {
    calendar: 'Coming up in the next day. Open Majarra if you want help getting ready.',
    mail: 'This mail names a deadline. Open Majarra if you want help with it.',
  },
  ar: {
    calendar: 'قادم خلال اليوم. افتح مجرة إن أردت المساعدة في الاستعداد.',
    mail: 'هذا البريد يذكر موعدًا نهائيًا. افتح مجرة إن أردت المساعدة فيه.',
  },
});

export function offerAlert(offer: Offer, locale: Locale): JobAlert {
  const words = WORDS[locale] ?? WORDS.en;
  return { title: alertGoal(offer.title), body: words[offer.source] };
}

export interface OffersLoopDeps {
  foresight: Pick<Foresight, 'look'>;
  notify: (alert: JobAlert, onClick: () => void) => void;
  focus: () => void;
  locale: () => Locale;
  /** Tells the window to read the list again. */
  changed?: () => void;
  every?: number;
  setInterval?: (run: () => void, ms: number) => { unref?: () => void };
}

/** Look now and every half hour. Answers the look, for tests. Never throws. */
export function startOffers(deps: OffersLoopDeps): () => Promise<void> {
  let busy = false;
  const look = async (): Promise<void> => {
    if (busy) return;
    busy = true;
    try {
      const added = await deps.foresight.look();
      if (added.length > 0) deps.changed?.();
      for (const offer of added) {
        try {
          deps.notify(offerAlert(offer, deps.locale()), deps.focus);
        } catch {
          // One failed notification does not stop the others.
        }
      }
    } catch {
      // The next look tries again.
    } finally {
      busy = false;
    }
  };
  const timer = (deps.setInterval ?? setInterval)(() => void look(), deps.every ?? OFFERS_EVERY_MS);
  timer.unref?.();
  return look;
}
