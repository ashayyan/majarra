import { describe, expect, it } from 'vitest';
import {
  ENGINE_DETECT_STATES,
  ENGINE_EVENT_TYPES,
  engineDetectSchema,
  engineEventSchema,
  engineInputSchema,
  parseEngineEvent,
} from '../src/engine.js';

const base = { runId: 'run-1', seq: 0 };

const valid = {
  text_delta: { ...base, type: 'text_delta', text: 'Hello' },
  tool_call: { ...base, type: 'tool_call', toolCallId: 't1', name: 'shell', input: { cmd: 'dir' } },
  approval_request: {
    ...base,
    type: 'approval_request',
    approvalId: 'a1',
    toolCallId: 't1',
    tool: 'shell',
    summary: 'dir C:\\Users',
    risk: 'high',
  },
  usage: { ...base, type: 'usage', inputTokens: 10, outputTokens: 5, cacheReadTokens: 2 },
  result: { ...base, type: 'result', status: 'completed' },
  error: { ...base, type: 'error', code: 'RATE_LIMITED', message: 'slow down', retryable: true },
} as const;

describe('engineEventSchema', () => {
  it('lists exactly the six event types', () => {
    expect([...ENGINE_EVENT_TYPES]).toEqual([
      'text_delta',
      'tool_call',
      'approval_request',
      'usage',
      'result',
      'error',
    ]);
    expect(Object.keys(valid)).toEqual([...ENGINE_EVENT_TYPES]);
  });

  it.each(Object.entries(valid))('accepts a valid %s', (_type, event) => {
    expect(engineEventSchema.safeParse(event).success).toBe(true);
  });

  it('rejects unknown event types', () => {
    expect(engineEventSchema.safeParse({ ...base, type: 'thinking', text: 'x' }).success).toBe(false);
    expect(parseEngineEvent({ ...base, type: 'done' }).ok).toBe(false);
  });

  it.each([
    ['missing runId', { type: 'text_delta', seq: 0, text: 'x' }],
    ['empty runId', { ...valid.text_delta, runId: '' }],
    ['negative seq', { ...valid.text_delta, seq: -1 }],
    ['fractional seq', { ...valid.text_delta, seq: 1.5 }],
    ['extra key', { ...valid.text_delta, extra: true }],
    ['negative tokens', { ...valid.usage, inputTokens: -1 }],
    ['negative cost', { ...valid.usage, costUsd: -0.01 }],
    ['unknown result status', { ...valid.result, status: 'maybe' }],
    ['unknown risk', { ...valid.approval_request, risk: 'extreme' }],
    ['unknown error code', { ...valid.error, code: 'OOPS' }],
    ['oversized text', { ...valid.text_delta, text: 'x'.repeat(64_001) }],
  ])('rejects %s', (_name, event) => {
    expect(engineEventSchema.safeParse(event).success).toBe(false);
  });

  it('parseEngineEvent returns the typed event or the issues', () => {
    const ok = parseEngineEvent(valid.usage);
    expect(ok).toEqual({ ok: true, event: valid.usage });
    const bad = parseEngineEvent({ ...valid.usage, outputTokens: 'five' });
    expect(bad.ok).toBe(false);
    if (!bad.ok) expect(bad.issues.length).toBeGreaterThan(0);
  });
});

describe('result fallback (P3-B7)', () => {
  it('names the backup that answered and why, and nothing else', () => {
    const result = { ...base, type: 'result', status: 'completed' };
    expect(engineEventSchema.safeParse({ ...result, fallback: { engine: 'codex', reason: 'AUTH_REQUIRED' } }).success).toBe(true);
    expect(engineEventSchema.safeParse({ ...result, fallback: { engine: 'codex', reason: 'INVALID_OUTPUT' } }).success).toBe(false);
    expect(engineEventSchema.safeParse({ ...result, fallback: { engine: 'codex', reason: 'TEAM_LIMIT' } }).success).toBe(false);
    expect(engineEventSchema.safeParse({ ...result, fallback: { engine: '', reason: 'NETWORK' } }).success).toBe(false);
    expect(engineEventSchema.safeParse({ ...result, fallback: { engine: 'codex', reason: 'NETWORK', key: 'x' } }).success).toBe(false);
  });
});

describe('engineDetectSchema', () => {
  it('has the four detect states', () => {
    expect([...ENGINE_DETECT_STATES]).toEqual(['not_installed', 'signed_out', 'ready', 'unsupported_version']);
  });

  it('accepts a state with an optional version', () => {
    expect(engineDetectSchema.safeParse({ state: 'ready', version: '2.1.0' }).success).toBe(true);
    expect(engineDetectSchema.safeParse({ state: 'not_installed' }).success).toBe(true);
  });

  it('rejects unknown states and extra keys (no token fields)', () => {
    expect(engineDetectSchema.safeParse({ state: 'logged_in' }).success).toBe(false);
    expect(engineDetectSchema.safeParse({ state: 'ready', token: 'x' }).success).toBe(false);
  });
});

describe('engineInputSchema', () => {
  it('accepts an approval decision and a user follow-up', () => {
    expect(
      engineInputSchema.safeParse({ type: 'approval_decision', approvalId: 'a1', decision: 'deny' }).success,
    ).toBe(true);
    expect(engineInputSchema.safeParse({ type: 'user_text', text: 'Go on' }).success).toBe(true);
  });

  it('rejects unknown decisions, blank text and unknown inputs', () => {
    expect(
      engineInputSchema.safeParse({ type: 'approval_decision', approvalId: 'a1', decision: 'maybe' }).success,
    ).toBe(false);
    expect(engineInputSchema.safeParse({ type: 'user_text', text: '   ' }).success).toBe(false);
    expect(engineInputSchema.safeParse({ type: 'kill' }).success).toBe(false);
  });
});
