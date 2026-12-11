import { z } from 'zod';
import { engineEventSchema } from './engine.js';
import type { IpcIssue } from './ipc.js';

/**
 * Payload of the `run.event` push channel: one engine event of a run, tagged with its thread.
 * Main validates every payload with this schema before it sends; the renderer may validate again.
 */
export const runEventPayloadSchema = z.strictObject({
  threadId: z.uuid(),
  event: engineEventSchema,
  /** The room member whose run this is (P2-B2); absent outside rooms. */
  botId: z.string().min(1).max(128).optional(),
});

export type RunEventPayload = z.output<typeof runEventPayloadSchema>;

export type RunEventParseResult =
  | { readonly ok: true; readonly payload: RunEventPayload }
  | { readonly ok: false; readonly issues: readonly IpcIssue[] };

/** Never throws; issues carry only paths and codes, never input values. */
export function parseRunEventPayload(value: unknown): RunEventParseResult {
  const r = runEventPayloadSchema.safeParse(value);
  if (r.success) return { ok: true, payload: r.data };
  return { ok: false, issues: r.error.issues.map((i) => ({ path: i.path.join('.'), code: i.code })) };
}
