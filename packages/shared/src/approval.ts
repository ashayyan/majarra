import { z } from 'zod';
import { approvalRequestEventSchema } from './engine.js';

/**
 * A pending approval as approval.listPending returns it (P1-B9): the fields of the
 * approval_request event its card was built from, under main's approval id, plus the run it
 * belongs to. Never the tool input. Strict, so nothing else can ride along to the renderer.
 */
export const pendingApprovalSchema = z.strictObject({
  approvalId: approvalRequestEventSchema.shape.approvalId,
  runId: approvalRequestEventSchema.shape.runId,
  toolCallId: approvalRequestEventSchema.shape.toolCallId,
  tool: approvalRequestEventSchema.shape.tool,
  summary: approvalRequestEventSchema.shape.summary,
  risk: approvalRequestEventSchema.shape.risk,
  /** Set when the request asked for the whole family: the chat it waits in, and the role's name. */
  threadId: z.uuid().optional(),
  roleLabel: z.string().max(60).optional(),
});

export type PendingApproval = z.output<typeof pendingApprovalSchema>;

/** What approval.listPending answers: the thread's pending approvals, oldest first. */
export const approvalListPendingResponseSchema = z.strictObject({
  approvals: z.array(pendingApprovalSchema),
});

export type ApprovalListPendingResponse = z.output<typeof approvalListPendingResponseSchema>;
