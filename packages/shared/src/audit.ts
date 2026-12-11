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
] as const;
export type AuditKind = (typeof AUDIT_KINDS)[number];

/** Longest stored summary, in characters (audit_event CHECK). */
export const AUDIT_SUMMARY_MAX = 500;
/** Most entries one audit.list page holds. */
export const AUDIT_LIST_MAX = 200;

const MAX_ID = 128;
const entryId = z.int().min(1).max(Number.MAX_SAFE_INTEGER);
const ref = z.string().min(1).max(MAX_ID).nullable();

export const auditRequestSchemas = {
  // One page, newest first: `limit` entries, or the `limit` just older than entry `before`.
  'audit.list': z.strictObject({ limit: z.int().min(1).max(AUDIT_LIST_MAX), before: entryId.optional() }),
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
} as const;

export type AuditChannel = keyof typeof auditRequestSchemas;
export const AUDIT_CHANNELS: readonly AuditChannel[] = Object.freeze(Object.keys(auditRequestSchemas) as AuditChannel[]);

export type AuditEvent = z.output<typeof auditEventSchema>;
export type AuditListResponse = z.output<(typeof auditResponseSchemas)['audit.list']>;
