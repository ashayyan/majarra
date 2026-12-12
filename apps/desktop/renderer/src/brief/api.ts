/**
 * P12-G4: the morning brief over the bridge. Every answer is read field by field; calls never
 * throw. Titles in a brief are the person's own calendar and mail: data, shown and quoted.
 */
import type { BriefSettingsView, BriefView, MajarraBridge } from '../bridge';

export type BriefResult<T> = { ok: true; value: T } | { ok: false; code: string };

const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;
const TITLE_MAX = 120;
const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const isTitle = (v: unknown): v is string => typeof v === 'string' && v.length > 0 && v.length <= TITLE_MAX;
const isIso = (v: unknown): v is string => typeof v === 'string' && !Number.isNaN(Date.parse(v));

export const isBriefTime = (v: unknown): v is string => typeof v === 'string' && TIME.test(v);

export function readBriefSettings(raw: unknown): BriefSettingsView | null {
  if (!isRecord(raw) || typeof raw.enabled !== 'boolean' || !isBriefTime(raw.time)) return null;
  return { enabled: raw.enabled, time: raw.time };
}

export function readBrief(raw: unknown): BriefView | null {
  if (!isRecord(raw)) return null;
  const { day, madeAt, meetings, deadlines, waiting, calendar, mail } = raw;
  if (typeof day !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(day) || !isIso(madeAt)) return null;
  if (!Array.isArray(meetings) || meetings.length > 20 || !Array.isArray(deadlines) || deadlines.length > 10) return null;
  if (typeof waiting !== 'number' || !Number.isInteger(waiting) || waiting < 0) return null;
  if (typeof calendar !== 'boolean' || typeof mail !== 'boolean') return null;
  const ms = meetings.map((m) => (isRecord(m) && isTitle(m.title) && isIso(m.at) ? { title: m.title, at: m.at } : null));
  if (ms.some((m) => m === null) || !deadlines.every(isTitle)) return null;
  return { day, madeAt, meetings: ms as { title: string; at: string }[], deadlines: [...deadlines], waiting, calendar, mail };
}

async function call<T>(run: () => Promise<unknown>, read: (data: unknown) => T | null): Promise<BriefResult<T>> {
  let answer: unknown;
  try {
    answer = await run();
  } catch {
    return { ok: false, code: 'UNAVAILABLE' };
  }
  if (!isRecord(answer) || typeof answer.ok !== 'boolean') return { ok: false, code: 'BAD_RESPONSE' };
  if (!answer.ok) {
    const code = isRecord(answer.error) && typeof answer.error.code === 'string' ? answer.error.code : 'BAD_RESPONSE';
    return { ok: false, code };
  }
  const value = read(answer.data);
  return value === null ? { ok: false, code: 'BAD_RESPONSE' } : { ok: true, value };
}

export function getBrief(bridge: MajarraBridge): Promise<BriefResult<{ settings: BriefSettingsView; today: BriefView | null }>> {
  return call(
    () => bridge.invoke('brief.get', {}),
    (data) => {
      if (!isRecord(data)) return null;
      const settings = readBriefSettings(data.settings);
      const today = data.today === null ? null : readBrief(data.today);
      return settings && (data.today === null || today) ? { settings, today } : null;
    },
  );
}

export function setBrief(bridge: MajarraBridge, settings: BriefSettingsView): Promise<BriefResult<BriefSettingsView>> {
  return call(
    () => bridge.invoke('brief.set', settings),
    (data) => (isRecord(data) ? readBriefSettings(data.settings) : null),
  );
}

/** Today's brief made now; the card in the corner is told to show it. */
export async function briefNow(bridge: MajarraBridge): Promise<BriefResult<BriefView>> {
  const result = await call(
    () => bridge.invoke('brief.now', {}),
    (data) => (isRecord(data) ? readBrief(data.today) : null),
  );
  if (result.ok) for (const listener of [...listeners]) listener(result.value);
  return result;
}

const listeners = new Set<(brief: BriefView) => void>();

/** Hear of a brief made now from the settings. Returns the way to stop. */
export function onBriefMade(listener: (brief: BriefView) => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}
