/**
 * Logbook reads (P4-F1) over audit.list, and "Save a copy" over audit.export. Main is trusted
 * for content (summaries arrive redacted) but not for shape: every answer is checked here and a
 * reader never throws. Only a code ever comes back on failure, never main's error text.
 */
import { readAuditEntry, type AuditEntry, type AuditKind, type MajarraBridge } from '../bridge';

export type AuditPageResult = { ok: true; events: AuditEntry[]; hasMore: boolean } | { ok: false };

export interface AuditQuery {
  limit: number;
  before?: number;
  kinds?: AuditKind[];
  botId?: string;
}

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null;

async function call(run: () => Promise<unknown>): Promise<{ ok: true; data: unknown } | { ok: false }> {
  try {
    const answer = await run();
    if (!isRecord(answer) || answer.ok !== true) return { ok: false };
    return { ok: true, data: answer.data };
  } catch {
    return { ok: false };
  }
}

/** One page of the log, newest first. Any entry of the wrong shape fails the whole page. */
export async function fetchAuditPage(bridge: MajarraBridge, query: AuditQuery): Promise<AuditPageResult> {
  const answer = await call(() => bridge.invoke('audit.list', query));
  if (!answer.ok || !isRecord(answer.data) || !Array.isArray(answer.data.events) || typeof answer.data.hasMore !== 'boolean') {
    return { ok: false };
  }
  const events = answer.data.events.map(readAuditEntry);
  if (events.some((e) => e === null)) return { ok: false };
  return { ok: true, events: events as AuditEntry[], hasMore: answer.data.hasMore };
}

export type SaveCopyResult = { status: 'saved'; count: number } | { status: 'cancelled' } | { status: 'failed' };

/** Ask main to save the window from..through with the filters. Main shows the dialog and writes. */
export async function saveAuditCopy(
  bridge: MajarraBridge,
  window: { from: number; through: number; kinds?: AuditKind[]; botId?: string },
): Promise<SaveCopyResult> {
  const answer = await call(() => bridge.invoke('audit.export', window));
  if (!answer.ok || !isRecord(answer.data) || typeof answer.data.saved !== 'boolean') return { status: 'failed' };
  const count = answer.data.count;
  if (!answer.data.saved) return { status: 'cancelled' };
  return typeof count === 'number' && Number.isInteger(count) && count >= 0 ? { status: 'saved', count } : { status: 'failed' };
}
