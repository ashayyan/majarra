import { describe, expect, it } from 'vitest';
import { AUDIT_CHANNELS, AUDIT_LIST_MAX, AUDIT_SUMMARY_MAX, auditResponseSchemas } from '../src/audit.js';
import { IPC_CHANNEL_NAMES } from '../src/channels.js';
import { parseIpcRequest } from '../src/ipc.js';

/** P4-B3: the audit log over IPC is read-only and strict both ways. */
const ok = (payload: unknown) => parseIpcRequest('audit.list', payload).ok;

const entry = {
  id: 7,
  at: '2026-12-11T09:00:00.000Z',
  kind: 'tool_call',
  threadId: 't',
  runId: 'r',
  botId: null,
  roomId: null,
  summary: 'Bash: git push',
};

describe('audit.list (P4-B3)', () => {
  it('is the only audit channel, and allowlisted', () => {
    expect(AUDIT_CHANNELS).toEqual(['audit.list']);
    expect(IPC_CHANNEL_NAMES).toContain('audit.list');
    // No channel can write, edit or delete an entry.
    expect(IPC_CHANNEL_NAMES.filter((c) => c.startsWith('audit.'))).toEqual(['audit.list']);
  });

  it('takes a limit of 1..200 and an optional positive integer cursor, nothing else', () => {
    expect(parseIpcRequest('audit.list', { limit: 50 })).toEqual({ ok: true, channel: 'audit.list', payload: { limit: 50 } });
    expect(ok({ limit: 1, before: 99 })).toBe(true);
    expect(ok({ limit: AUDIT_LIST_MAX })).toBe(true);
    for (const bad of [
      {},
      { limit: 0 },
      { limit: AUDIT_LIST_MAX + 1 },
      { limit: 1.5 },
      { limit: '10' },
      { limit: 10, before: 0 },
      { limit: 10, before: -1 },
      { limit: 10, before: 'abc' },
      { limit: 10, kind: 'tool_call' },
      { limit: 10, summary: 'x' },
      null,
    ]) {
      expect(ok(bad)).toBe(false);
    }
  });

  it('answers entries of the known kinds with bounded summaries only', () => {
    const schema = auditResponseSchemas['audit.list'];
    expect(schema.safeParse({ events: [entry], hasMore: false }).success).toBe(true);
    expect(schema.safeParse({ events: [{ ...entry, kind: 'made_up' }], hasMore: false }).success).toBe(false);
    expect(schema.safeParse({ events: [{ ...entry, summary: 'x'.repeat(AUDIT_SUMMARY_MAX + 1) }], hasMore: false }).success).toBe(false);
    expect(schema.safeParse({ events: [{ ...entry, value: 'secret' }], hasMore: false }).success).toBe(false);
    expect(schema.safeParse({ events: [], hasMore: false, extra: 1 }).success).toBe(false);
  });
});
