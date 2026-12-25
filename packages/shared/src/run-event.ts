import { z } from 'zod';
import { engineEventSchema } from './engine.js';
import type { IpcIssue } from './ipc.js';
import { neverStopSchema } from './tool.js';

/** A step that was refused with no card. The orchestrator says it, never an engine. */
export const toolRefusedEventSchema = z.strictObject({
  type: z.literal('tool_refused'),
  runId: z.string().min(1).max(128),
  seq: z.number().int().nonnegative(),
  toolCallId: z.string().min(1).max(128),
  never: neverStopSchema.optional(),
});

/**
 * Payload of the `run.event` push channel: one event of a run, tagged with its thread.
 * Main validates every payload with this schema before it sends; the renderer may validate again.
 */
export const runEventPayloadSchema = z.strictObject({
  threadId: z.uuid(),
  event: z.union([engineEventSchema, toolRefusedEventSchema]),
  /** The room member whose run this is (P2-B2); absent outside rooms. */
  botId: z.string().min(1).max(128).optional(),
});

export type RunEventPayload = z.output<typeof runEventPayloadSchema>;
export type RunPushEvent = RunEventPayload['event'];

export type RunEventParseResult =
  | { readonly ok: true; readonly payload: RunEventPayload }
  | { readonly ok: false; readonly issues: readonly IpcIssue[] };

/** Never throws; issues carry only paths and codes, never input values. */
export function parseRunEventPayload(value: unknown): RunEventParseResult {
  const r = runEventPayloadSchema.safeParse(value);
  if (r.success) return { ok: true, payload: r.data };
  return { ok: false, issues: r.error.issues.map((i) => ({ path: i.path.join('.'), code: i.code })) };
}
