import { z } from 'zod';
import type { IpcIssue } from './ipc.js';

/** Longest thread title, same as thread.create accepts. */
export const THREAD_TITLE_MAX = 200;

/**
 * Payload of the `thread.updated` push channel (P1.5-B6): a thread's row changed in main, today
 * only its title (generated after the first completed reply). Main validates before it sends.
 */
export const threadUpdatedPayloadSchema = z.strictObject({
  threadId: z.uuid(),
  title: z.string().min(1).max(THREAD_TITLE_MAX),
});

export type ThreadUpdatedPayload = z.output<typeof threadUpdatedPayloadSchema>;

export type ThreadUpdatedParseResult =
  | { readonly ok: true; readonly payload: ThreadUpdatedPayload }
  | { readonly ok: false; readonly issues: readonly IpcIssue[] };

/** Never throws; issues carry only paths and codes, never input values. */
export function parseThreadUpdatedPayload(value: unknown): ThreadUpdatedParseResult {
  const r = threadUpdatedPayloadSchema.safeParse(value);
  if (r.success) return { ok: true, payload: r.data };
  return { ok: false, issues: r.error.issues.map((i) => ({ path: i.path.join('.'), code: i.code })) };
}
