import { z } from 'zod';

/**
 * Audit log IPC (P4-B3). Read-only: the renderer pages through the append-only audit_event table,
 * newest first. Nothing over IPC writes, edits or deletes an entry. A summary is redacted text
 * (a tool name and redacted target, a secret's label, a bot's name), never a secret value.
 */

export const AUDIT_KINDS = [
  'tool_call',
  'approval_decision',
  'run_stop',
  'secret_put',
  'secret_delete',
  'bot_change',
  'room_change',
  // P5-B1: routine create/update/delete, and each firing (started, refused, skipped, missed, settled).
  'routine_change',
  'routine_run',
  // P11-B1: goal-mode jobs: started, planned, each step passed or failed, blocked, answered, ended.
  'job_change',
  // God mode (2026-12-17): turned on, turned off (and why), each purchase counted against its cap.
  'god_mode',
] as const;
export type AuditKind = (typeof AUDIT_KINDS)[number];

/** Longest stored summary, in characters (audit_event CHECK). */
export const AUDIT_SUMMARY_MAX = 500;
/** Most entries one audit.list page holds. */
export const AUDIT_LIST_MAX = 200;
/** Most entries one audit.export copy holds (P4-F1): the logbook pages far fewer into view. */
export const AUDIT_EXPORT_MAX = 10_000;

const MAX_ID = 128;
const entryId = z.int().min(1).max(Number.MAX_SAFE_INTEGER);
const ref = z.string().min(1).max(MAX_ID).nullable();

/**
 * P4-F1 filters, shared by audit.list and audit.export: only these kinds (each at most once),
 * only entries naming this bot. Left out: every kind, every bot.
 */
const kindsFilter = z
  .array(z.enum(AUDIT_KINDS))
  .min(1)
  .max(AUDIT_KINDS.length)
  .refine((kinds) => new Set(kinds).size === kinds.length, { message: 'Each kind at most once' });
const botFilter = z.string().min(1).max(MAX_ID);

export const auditRequestSchemas = {
  // One page, newest first: `limit` entries, or the `limit` just older than entry `before`,
  // optionally only some kinds and one bot (P4-F1).
  'audit.list': z.strictObject({
    limit: z.int().min(1).max(AUDIT_LIST_MAX),
    before: entryId.optional(),
    kinds: kindsFilter.optional(),
    botId: botFilter.optional(),
  }),
  // P4-F1 "Save a copy": main asks where with its own save dialog and writes the entries from
  // `from` to `through` (ids, both included) that pass the same filters, as JSON. The renderer
  // names a window of the log, never a path or the file's content. Read-only on the log.
  'audit.export': z
    .strictObject({ from: entryId, through: entryId, kinds: kindsFilter.optional(), botId: botFilter.optional() })
    .refine((p) => p.from <= p.through, { message: 'from must not be after through' }),
} as const;

export const auditEventSchema = z.strictObject({
  id: entryId,
  at: z.string().max(64),
  kind: z.enum(AUDIT_KINDS),
  threadId: ref,
  runId: ref,
  botId: ref,
  roomId: ref,
  summary: z.string().max(AUDIT_SUMMARY_MAX),
});

export const auditResponseSchemas = {
  'audit.list': z.strictObject({ events: z.array(auditEventSchema).max(AUDIT_LIST_MAX), hasMore: z.boolean() }),
  // saved false: the person closed the dialog; nothing was written.
  'audit.export': z.strictObject({ saved: z.boolean(), count: z.int().min(0).max(AUDIT_EXPORT_MAX) }),
} as const;

export type AuditChannel = keyof typeof auditRequestSchemas;
export const AUDIT_CHANNELS: readonly AuditChannel[] = Object.freeze(Object.keys(auditRequestSchemas) as AuditChannel[]);

export type AuditEvent = z.output<typeof auditEventSchema>;
export type AuditListResponse = z.output<(typeof auditResponseSchemas)['audit.list']>;
export type AuditExportResponse = z.output<(typeof auditResponseSchemas)['audit.export']>;
export type AuditFilter = { kinds?: AuditKind[] | undefined; botId?: string | undefined };

export type AuditAppendedParseResult =
  | { ok: true; payload: AuditEvent }
  | { ok: false; issues: { path: string; code: string }[] };

/**
 * audit.appended push payload (P4-F1): one entry just written, the same shape audit.list answers
 * (its summary already redacted). The logbook shows it as it happens. Check before main sends it;
 * never throws, issues carry paths and codes only.
 */
export function parseAuditAppendedPayload(payload: unknown): AuditAppendedParseResult {
  const r = auditEventSchema.safeParse(payload);
  if (r.success) return { ok: true, payload: r.data };
  return { ok: false, issues: r.error.issues.map((i) => ({ path: i.path.join('.'), code: i.code })) };
}
