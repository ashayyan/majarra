import { describe, expect, it } from 'vitest';
import {
  AUDIT_CHANNELS,
  AUDIT_EXPORT_MAX,
  AUDIT_KINDS,
  AUDIT_LIST_MAX,
  AUDIT_SUMMARY_MAX,
  auditResponseSchemas,
  parseAuditAppendedPayload,
} from '../src/audit.js';
import { AUDIT_APPENDED_CHANNEL, IPC_CHANNEL_NAMES, IPC_PUSH_CHANNEL_NAMES } from '../src/channels.js';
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
  it('list and export (P4-F1) are the only audit channels, and allowlisted', () => {
    expect(AUDIT_CHANNELS).toEqual(['audit.list', 'audit.export']);
    // No channel can write, edit or delete an entry: export only reads the log.
    expect(IPC_CHANNEL_NAMES.filter((c) => c.startsWith('audit.'))).toEqual(['audit.list', 'audit.export']);
  });

  it('takes a limit of 1..200 and an optional positive integer cursor, nothing else', () => {
    expect(parseIpcRequest('audit.list', { limit: 50 })).toEqual({ ok: true, channel: 'audit.list', payload: { limit: 50 } });
    expect(ok({ limit: 1, before: 99 })).toBe(true);
    expect(ok({ limit: AUDIT_LIST_MAX })).toBe(true);
    // P4-F1 filters: some kinds, one bot.
    expect(ok({ limit: 10, kinds: ['tool_call', 'approval_decision'], botId: 'b1' })).toBe(true);
    expect(ok({ limit: 10, kinds: [...AUDIT_KINDS] })).toBe(true);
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
      { limit: 10, kinds: [] },
      { limit: 10, kinds: ['made_up'] },
      { limit: 10, kinds: ['tool_call', 'tool_call'] },
      { limit: 10, kinds: 'tool_call' },
      { limit: 10, botId: '' },
      { limit: 10, botId: 'x'.repeat(129) },
      { limit: 10, roomId: 'r' },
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

describe('audit.export (P4-F1)', () => {
  const okExport = (payload: unknown) => parseIpcRequest('audit.export', payload).ok;

  it('names a window of ids and the same filters, never a path or content', () => {
    expect(okExport({ from: 1, through: 9 })).toBe(true);
    expect(okExport({ from: 4, through: 4, kinds: ['secret_put'], botId: 'b1' })).toBe(true);
    for (const bad of [
      {},
      { from: 1 },
      { from: 9, through: 1 },
      { from: 0, through: 1 },
      { from: 1, through: 2, path: '/tmp/x.json' },
      { from: 1, through: 2, events: [] },
      { from: 1, through: 2, kinds: [] },
      null,
    ]) {
      expect(okExport(bad)).toBe(false);
    }
  });

  it('answers saved and a bounded count only', () => {
    const schema = auditResponseSchemas['audit.export'];
    expect(schema.safeParse({ saved: true, count: 3 }).success).toBe(true);
    expect(schema.safeParse({ saved: false, count: 0 }).success).toBe(true);
    expect(schema.safeParse({ saved: true, count: AUDIT_EXPORT_MAX + 1 }).success).toBe(false);
    expect(schema.safeParse({ saved: true, count: 1, path: '/x' }).success).toBe(false);
  });
});

describe('audit.appended push (P4-F1)', () => {
  it('is a push channel, never invoked', () => {
    expect(AUDIT_APPENDED_CHANNEL).toBe('audit.appended');
    expect(IPC_PUSH_CHANNEL_NAMES).toContain('audit.appended');
    expect(IPC_CHANNEL_NAMES).not.toContain('audit.appended' as never);
  });

  it('carries one entry in the audit.list shape, strictly', () => {
    expect(parseAuditAppendedPayload(entry)).toEqual({ ok: true, payload: entry });
    for (const bad of [{ ...entry, kind: 'made_up' }, { ...entry, value: 'x' }, { ...entry, summary: 'x'.repeat(AUDIT_SUMMARY_MAX + 1) }, null]) {
      const r = parseAuditAppendedPayload(bad);
      expect(r.ok).toBe(false);
      if (!r.ok) expect(JSON.stringify(r.issues)).not.toContain('x'.repeat(20));
    }
  });
});
