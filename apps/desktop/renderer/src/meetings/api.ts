/**
 * P12-J3/J4: meetings the bots recorded, over the bridge. Checked and never throws, like the other
 * settings calls. The words came from meeting notes, so the screen shows them as text only.
 */
import {
  MEETING_ITEM_TEXT_MAX,
  MEETING_OWNER_MAX,
  MEETING_SERIES_MAX,
  MEETING_SUMMARY_MAX,
  MEETING_TITLE_MAX,
  type MajarraBridge,
  type MeetingActionView,
  type MeetingDecisionView,
  type MeetingListedView,
  type MeetingSeriesView,
  type MeetingSummaryView,
  type MeetingsView,
} from '../bridge';

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const isText = (v: unknown, max: number): v is string => typeof v === 'string' && v.trim().length > 0 && v.length <= max;
const isDay = (v: unknown): v is string => typeof v === 'string' && DAY.test(v);
const isCount = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v) && v >= 0;

function readSeries(v: unknown): MeetingSeriesView | null {
  if (!isRecord(v) || !isText(v.series, MEETING_SERIES_MAX) || !isCount(v.meetings) || !isDay(v.lastHeld)) return null;
  return { series: v.series, meetings: v.meetings, lastHeld: v.lastHeld };
}

function readDecision(v: unknown): MeetingDecisionView | null {
  if (!isRecord(v) || typeof v.id !== 'string' || !UUID.test(v.id) || !isText(v.text, MEETING_ITEM_TEXT_MAX) || !isDay(v.decidedOn)) return null;
  if (v.replaced !== undefined && !isText(v.replaced, MEETING_ITEM_TEXT_MAX)) return null;
  return { id: v.id, text: v.text, decidedOn: v.decidedOn, ...(v.replaced !== undefined && { replaced: v.replaced }) };
}

function readAction(v: unknown): MeetingActionView | null {
  if (!isRecord(v) || typeof v.id !== 'string' || !UUID.test(v.id) || !isText(v.text, MEETING_ITEM_TEXT_MAX) || !isDay(v.setOn)) return null;
  if (v.owner !== undefined && !isText(v.owner, MEETING_OWNER_MAX)) return null;
  if (v.due !== undefined && !isDay(v.due)) return null;
  return {
    id: v.id,
    text: v.text,
    setOn: v.setOn,
    ...(v.owner !== undefined && { owner: v.owner }),
    ...(v.due !== undefined && { due: v.due }),
  };
}

function readListed(v: unknown): MeetingListedView | null {
  if (!isRecord(v) || typeof v.id !== 'string' || !UUID.test(v.id) || !isText(v.title, MEETING_TITLE_MAX) || !isDay(v.heldOn)) return null;
  if (!isCount(v.decisions) || !isCount(v.actions)) return null;
  return { id: v.id, title: v.title, heldOn: v.heldOn, decisions: v.decisions, actions: v.actions };
}

const all = <T>(v: unknown, read: (x: unknown) => T | null): T[] | null => {
  if (!Array.isArray(v)) return null;
  const out = v.map(read);
  return out.every((x) => x !== null) ? (out as T[]) : null;
};

type Channel = 'meetings.series' | 'meetings.get' | 'meetings.summary' | 'meetings.forget' | 'meetings.forgetSeries';
type Answer = { ok: true; data: unknown } | { ok: false; code: string };
export type Failed = { ok: false; code: string };

async function call(bridge: MajarraBridge, channel: Channel, payload: Record<string, unknown>): Promise<Answer> {
  if (!bridge.channels.includes(channel)) return { ok: false, code: 'NOT_IMPLEMENTED' };
  let reply: unknown;
  try {
    reply = await bridge.invoke(channel, payload as never);
  } catch {
    return { ok: false, code: 'UNAVAILABLE' };
  }
  if (!isRecord(reply) || typeof reply.ok !== 'boolean') return { ok: false, code: 'BAD_RESPONSE' };
  if (!reply.ok) return { ok: false, code: isRecord(reply.error) && typeof reply.error.code === 'string' ? reply.error.code : 'BAD_RESPONSE' };
  return { ok: true, data: reply.data };
}

const bad: Failed = { ok: false, code: 'BAD_RESPONSE' };

export async function listMeetingSeries(bridge: MajarraBridge): Promise<{ ok: true; series: MeetingSeriesView[] } | Failed> {
  const answer = await call(bridge, 'meetings.series', {});
  if (!answer.ok) return answer;
  const series = isRecord(answer.data) ? all(answer.data.series, readSeries) : null;
  return series ? { ok: true, series } : bad;
}

export async function getMeetingSeries(bridge: MajarraBridge, series: string): Promise<{ ok: true; view: MeetingsView } | Failed> {
  const answer = await call(bridge, 'meetings.get', { series });
  if (!answer.ok) return answer;
  const d = answer.data;
  if (!isRecord(d) || !isText(d.series, MEETING_SERIES_MAX)) return bad;
  const decisions = all(d.decisions, readDecision);
  const openActions = all(d.openActions, readAction);
  const meetings = all(d.meetings, readListed);
  return decisions && openActions && meetings ? { ok: true, view: { series: d.series, decisions, openActions, meetings } } : bad;
}

export async function getMeetingSummary(bridge: MajarraBridge, id: string): Promise<{ ok: true; meeting: MeetingSummaryView } | Failed> {
  const answer = await call(bridge, 'meetings.summary', { id });
  if (!answer.ok) return answer;
  const d = answer.data;
  if (!isRecord(d) || d.id !== id || !isText(d.series, MEETING_SERIES_MAX) || !isText(d.title, MEETING_TITLE_MAX) || !isDay(d.heldOn)) return bad;
  if (!isText(d.summary, MEETING_SUMMARY_MAX)) return bad;
  return { ok: true, meeting: { id, series: d.series, title: d.title, heldOn: d.heldOn, summary: d.summary } };
}

export async function forgetMeeting(bridge: MajarraBridge, id: string): Promise<{ ok: true } | Failed> {
  const answer = await call(bridge, 'meetings.forget', { id });
  if (!answer.ok) return answer;
  return isRecord(answer.data) && answer.data.forgotten === true ? { ok: true } : bad;
}

export async function forgetMeetingSeries(bridge: MajarraBridge, series: string): Promise<{ ok: true; forgotten: number } | Failed> {
  const answer = await call(bridge, 'meetings.forgetSeries', { series });
  if (!answer.ok) return answer;
  return isRecord(answer.data) && isCount(answer.data.forgotten) ? { ok: true, forgotten: answer.data.forgotten } : bad;
}
