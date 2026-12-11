import { describe, expect, it } from 'vitest';
import { approvalListPendingResponseSchema, pendingApprovalSchema } from '../src/approval.js';

const card = {
  approvalId: 'ap-1',
  runId: 'run-1',
  toolCallId: 'tc-1',
  tool: 'Bash',
  summary: 'ls',
  risk: 'high',
} as const;

describe('pending approval schema (P1-B9)', () => {
  it('accepts exactly the card fields', () => {
    expect(pendingApprovalSchema.parse(card)).toEqual(card);
    expect(approvalListPendingResponseSchema.parse({ approvals: [card] })).toEqual({ approvals: [card] });
  });

  it.each([
    ['tool input', { ...card, input: { command: 'ls' } }],
    ['thread id', { ...card, threadId: 't' }],
    ['unknown risk', { ...card, risk: 'extreme' }],
    ['empty id', { ...card, approvalId: '' }],
    ['missing summary', { approvalId: 'ap-1', runId: 'run-1', toolCallId: 'tc-1', tool: 'Bash', risk: 'high' }],
  ])('rejects an entry with %s', (_name, entry) => {
    expect(pendingApprovalSchema.safeParse(entry).success).toBe(false);
  });

  it('rejects extra keys on the response', () => {
    expect(approvalListPendingResponseSchema.safeParse({ approvals: [], more: true }).success).toBe(false);
  });
});
