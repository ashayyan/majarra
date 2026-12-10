import { describe, expect, it } from 'vitest';
import { IPC_CHANNEL_NAMES } from '../src/channels.js';
import { parseIpcRequest } from '../src/ipc.js';

describe('approval.decide request', () => {
  it('is allowlisted', () => {
    expect(IPC_CHANNEL_NAMES).toContain('approval.decide');
  });

  it('accepts an approval id with approve or deny', () => {
    for (const decision of ['approve', 'deny'] as const) {
      expect(parseIpcRequest('approval.decide', { approvalId: 'ap-1', decision })).toEqual({
        ok: true,
        channel: 'approval.decide',
        payload: { approvalId: 'ap-1', decision },
      });
    }
  });

  it('rejects missing, empty, oversized, unknown or extra fields', () => {
    const bad: unknown[] = [
      undefined,
      null,
      {},
      { approvalId: 'ap-1' },
      { decision: 'deny' },
      { approvalId: '', decision: 'deny' },
      { approvalId: 'a'.repeat(129), decision: 'deny' },
      { approvalId: 1, decision: 'deny' },
      { approvalId: 'ap-1', decision: 'allow' },
      { approvalId: 'ap-1', decision: 'approve', runId: 'r' },
    ];
    for (const payload of bad) {
      const r = parseIpcRequest('approval.decide', payload);
      expect(r.ok).toBe(false);
      if (!r.ok) expect(r.error.code).toBe('INVALID_PAYLOAD');
    }
  });
});
