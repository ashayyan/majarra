import { z } from 'zod';

/**
 * P12-J3 and P12-J4: what a bot keeps after a meeting. The person hands it the notes or a
 * transcript (an attached file, read as outside text); the bot records a short summary, the
 * decisions and the actions, under the meeting's series (its recurring name, like "Weekly
 * marketing"). The next meeting in the series starts from the decisions still in force: a later
 * decision can replace an earlier one, and only the newest stands. Follow-up mails are never sent
 * from here: the bot writes them as drafts, and each send waits for the person.
 */

export const MEETING_SERIES_MAX = 120;
export const MEETING_TITLE_MAX = 200;
export const MEETING_SUMMARY_MAX = 4000;
export const MEETING_ITEM_TEXT_MAX = 500;
export const MEETING_OWNER_MAX = 120;
/** Decisions or actions one meeting records at most, each. */
export const MEETING_ITEMS_MAX = 30;
/** Meetings kept per series; the oldest go first, with their items. */
export const MEETINGS_PER_SERIES_MAX = 200;
/** Decisions in force and open actions one look returns at most, each. */
export const MEETING_LOOK_MAX = 100;

const day = z.iso.date();
const text = (max: number) => z.string().trim().min(1).max(max);

export const meetingDecisionInputSchema = z.strictObject({
  text: text(MEETING_ITEM_TEXT_MAX),
  /** The id of an earlier decision in the same series that this one replaces. */
  replaces: z.uuid().optional(),
});

export const meetingActionInputSchema = z.strictObject({
  text: text(MEETING_ITEM_TEXT_MAX),
  owner: text(MEETING_OWNER_MAX).optional(),
  due: day.optional(),
});

export const meetingRecordSchema = z.strictObject({
  series: text(MEETING_SERIES_MAX),
  title: text(MEETING_TITLE_MAX),
  /** The day the meeting was held (YYYY-MM-DD). */
  date: day,
  summary: text(MEETING_SUMMARY_MAX),
  decisions: z.array(meetingDecisionInputSchema).max(MEETING_ITEMS_MAX).default([]),
  actions: z.array(meetingActionInputSchema).max(MEETING_ITEMS_MAX).default([]),
  /** Ids of open actions from earlier meetings in the series that were finished. */
  done: z.array(z.uuid()).max(MEETING_ITEMS_MAX).default([]),
});
export type MeetingRecord = z.infer<typeof meetingRecordSchema>;

/** One series as the person or a bot sees it. */
export interface MeetingSeriesView {
  readonly series: string;
  readonly meetings: number;
  /** The newest meeting's day. */
  readonly lastHeld: string;
}

export interface MeetingDecisionView {
  readonly id: string;
  readonly text: string;
  /** The day of the meeting that made it. */
  readonly decidedOn: string;
  /** The decision it replaced, when it replaced one. */
  readonly replaced?: string;
}

export interface MeetingActionView {
  readonly id: string;
  readonly text: string;
  readonly owner?: string;
  readonly due?: string;
  /** The day of the meeting that set it. */
  readonly setOn: string;
}

/** Where a series stands: the decisions in force and the actions still open. */
export interface MeetingSeriesState {
  readonly series: string;
  readonly decisions: readonly MeetingDecisionView[];
  readonly openActions: readonly MeetingActionView[];
}

/** The key a series is matched by: case and spacing never make two series. */
export function meetingSeriesKey(series: string): string {
  return series.trim().replace(/\s+/g, ' ').toLocaleLowerCase('en');
}

/** P12-J3/J4 in the app: the person reads and forgets what the bots recorded. */
const seriesName = text(MEETING_SERIES_MAX);
const meetingId = z.uuid();

export const meetingSeriesViewSchema = z.strictObject({ series: seriesName, meetings: z.number().int().min(1), lastHeld: day });
export const meetingDecisionViewSchema = z.strictObject({
  id: z.uuid(),
  text: z.string().min(1).max(MEETING_ITEM_TEXT_MAX),
  decidedOn: day,
  replaced: z.string().min(1).max(MEETING_ITEM_TEXT_MAX).optional(),
});
export const meetingActionViewSchema = z.strictObject({
  id: z.uuid(),
  text: z.string().min(1).max(MEETING_ITEM_TEXT_MAX),
  owner: z.string().min(1).max(MEETING_OWNER_MAX).optional(),
  due: day.optional(),
  setOn: day,
});
export const meetingListedSchema = z.strictObject({
  id: meetingId,
  title: z.string().min(1).max(MEETING_TITLE_MAX),
  heldOn: day,
  decisions: z.number().int().min(0),
  actions: z.number().int().min(0),
});
export type MeetingListedView = z.infer<typeof meetingListedSchema>;

export const meetingRequestSchemas = {
  // The series recorded, the most recently held first.
  'meetings.series': z.strictObject({}),
  // One series: decisions in force, open actions and its meetings, newest first.
  'meetings.get': z.strictObject({ series: seriesName }),
  // One meeting's summary.
  'meetings.summary': z.strictObject({ id: meetingId }),
  // Forget one meeting with its decisions and actions.
  'meetings.forget': z.strictObject({ id: meetingId }),
  // Forget every meeting of a series.
  'meetings.forgetSeries': z.strictObject({ series: seriesName }),
} as const;

export const meetingResponseSchemas = {
  'meetings.series': z.strictObject({ series: z.array(meetingSeriesViewSchema) }),
  'meetings.get': z.strictObject({
    series: seriesName,
    decisions: z.array(meetingDecisionViewSchema).max(MEETING_LOOK_MAX),
    openActions: z.array(meetingActionViewSchema).max(MEETING_LOOK_MAX),
    meetings: z.array(meetingListedSchema).max(MEETINGS_PER_SERIES_MAX),
  }),
  'meetings.summary': z.strictObject({
    id: meetingId,
    series: seriesName,
    title: z.string().min(1).max(MEETING_TITLE_MAX),
    heldOn: day,
    summary: z.string().min(1).max(MEETING_SUMMARY_MAX),
  }),
  'meetings.forget': z.strictObject({ forgotten: z.literal(true) }),
  'meetings.forgetSeries': z.strictObject({ forgotten: z.number().int().min(0) }),
} as const;

export type MeetingChannel = keyof typeof meetingRequestSchemas;
export type MeetingsSeriesResponse = z.output<(typeof meetingResponseSchemas)['meetings.series']>;
export type MeetingsGetResponse = z.output<(typeof meetingResponseSchemas)['meetings.get']>;
export type MeetingsSummaryResponse = z.output<(typeof meetingResponseSchemas)['meetings.summary']>;
