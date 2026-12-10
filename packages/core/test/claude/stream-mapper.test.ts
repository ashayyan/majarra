import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { EngineEventBody } from '@majarra/shared';
import { describe, expect, it } from 'vitest';
import { ClaudeStreamMapper, classifyClaudeTool, type MapResult } from '../../src/engines/claude/stream-mapper.js';

const fixture = (name: string): string[] =>
  readFileSync(fileURLToPath(new URL(`../fixtures/claude/${name}`, import.meta.url)), 'utf8')
    .split('\n')
    .filter((l) => l.trim().length > 0);

function mapAll(lines: readonly string[]): { events: EngineEventBody[]; results: MapResult[] } {
  const mapper = new ClaudeStreamMapper();
  const results = lines.map((l) => mapper.map(l));
  return { events: results.flatMap((r) => r.events), results };
}

const resultLine = (extra: Record<string, unknown>): string =>
  JSON.stringify({
    type: 'result',
    subtype: 'success',
    is_error: false,
    total_cost_usd: 0,
    usage: { input_tokens: 0, output_tokens: 0, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 },
    ...extra,
  });

describe('ClaudeStreamMapper on recorded Claude Code 2.1.337 streams', () => {
  it('plain: text, then exact usage from the result line, then completed', () => {
    const { events } = mapAll(fixture('plain.jsonl'));
    expect(events).toEqual([
      { type: 'text_delta', text: 'مرحبا، hello from Majarra' },
      {
        type: 'usage',
        inputTokens: 2,
        outputTokens: 15,
        cacheReadTokens: 649,
        cacheWriteTokens: 2419,
        costUsd: 0.00049799,
      },
      { type: 'result', status: 'completed' },
    ]);
  });

  it('tool call: maps tool_use to tool_call with the CLI tool id and input', () => {
    const { events } = mapAll(fixture('tool-call.jsonl'));
    expect(events[0]).toEqual({
      type: 'tool_call',
      toolCallId: 'toolu_01BAWWNZ7T5yhgzCx26kZkCu',
      name: 'Read',
      input: { file_path: 'C:/Users/majarra/work/note.txt' },
    });
    expect(events.map((e) => e.type)).toEqual(['tool_call', 'text_delta', 'usage', 'result']);
  });

  it('approval: a can_use_tool control request becomes approval_request and a pending approval', () => {
    const { events, results } = mapAll(fixture('approval.jsonl'));
    expect(events.at(-1)).toEqual({
      type: 'approval_request',
      approvalId: 'f0f5a0a5-ba75-41d1-b47c-1152c8191ce9',
      toolCallId: 'toolu_01RxEBNjviAnkBJy9o8tdtfV',
      tool: 'Bash',
      summary: 'echo hello > probe.txt',
      risk: 'high',
    });
    expect(results.at(-1)?.approval).toEqual({
      approvalId: 'f0f5a0a5-ba75-41d1-b47c-1152c8191ce9',
      input: { command: 'echo hello > probe.txt', description: 'Write hello to probe.txt' },
    });
  });

  it('approval deny continuation: no tool_call, ends completed', () => {
    const { events } = mapAll(fixture('approval-deny.jsonl'));
    expect(events.some((e) => e.type === 'tool_call')).toBe(false);
    expect(events.at(-1)).toEqual({ type: 'result', status: 'completed' });
  });

  it('error: an API error result ends with one error event and no synthetic text', () => {
    const { events, results } = mapAll(fixture('error.jsonl'));
    expect(events.some((e) => e.type === 'text_delta')).toBe(false);
    expect(events.at(-1)).toMatchObject({ type: 'error', code: 'UNKNOWN', retryable: false });
    expect(results.filter((r) => r.terminal)).toHaveLength(1);
  });

  it.each([
    [401, 'AUTH_REQUIRED', false],
    [429, 'RATE_LIMITED', true],
    [529, 'NETWORK', true],
    [500, 'NETWORK', true],
    [404, 'UNKNOWN', false],
  ] as const)('error status %i maps to %s', (status, code, retryable) => {
    const { events } = mapAll([resultLine({ is_error: true, api_error_status: status, result: 'boom' })]);
    expect(events.at(-1)).toMatchObject({ type: 'error', code, retryable });
  });

  it('an authentication_failed assistant error maps to AUTH_REQUIRED even without a status', () => {
    const assistant = JSON.stringify({
      type: 'assistant',
      error: 'authentication_failed',
      is_api_error_message: true,
      message: { role: 'assistant', content: [{ type: 'text', text: 'Please run /login' }] },
    });
    const { events } = mapAll([assistant, resultLine({ is_error: true, result: 'Please run /login' })]);
    expect(events).toEqual([expect.objectContaining({ type: 'error', code: 'AUTH_REQUIRED' })]);
  });

  it('a budget-cap result is an error, not a completed run', () => {
    const { events } = mapAll([resultLine({ subtype: 'error_max_budget_usd', is_error: true })]);
    expect(events.at(-1)).toMatchObject({ type: 'error', code: 'UNKNOWN', retryable: false });
  });

  it('a line that is not JSON ends the run with INVALID_OUTPUT', () => {
    const { events, results } = mapAll(['not json at all']);
    expect(events).toEqual([expect.objectContaining({ type: 'error', code: 'INVALID_OUTPUT' })]);
    expect(results[0]?.terminal).toBe(true);
  });

  it('ignores system, rate limit, user and unknown lines', () => {
    const lines = [
      JSON.stringify({ type: 'system', subtype: 'init' }),
      JSON.stringify({ type: 'rate_limit_event' }),
      JSON.stringify({ type: 'user', message: { content: [] } }),
      JSON.stringify({ type: 'something_new_in_a_later_cli' }),
    ];
    expect(mapAll(lines).events).toEqual([]);
  });

  it('splits text longer than the schema limit into several deltas', () => {
    const text = 'م'.repeat(64_000 * 2 + 10);
    const line = JSON.stringify({ type: 'assistant', message: { content: [{ type: 'text', text }] } });
    const { events } = mapAll([line]);
    expect(events).toHaveLength(3);
    expect(events.map((e) => (e.type === 'text_delta' ? e.text : '')).join('')).toBe(text);
  });

  it('caps the approval summary at 4000 characters', () => {
    const line = JSON.stringify({
      type: 'control_request',
      request_id: 'r1',
      request: { subtype: 'can_use_tool', tool_name: 'Bash', tool_use_id: 't1', input: { command: 'x'.repeat(5000) } },
    });
    const [event] = mapAll([line]).events;
    expect(event?.type === 'approval_request' && event.summary.length).toBe(4000);
  });

  it('flags other control requests as unsupported so the adapter can refuse them', () => {
    const line = JSON.stringify({ type: 'control_request', request_id: 'r9', request: { subtype: 'mcp_message' } });
    const [result] = mapAll([line]).results;
    expect(result).toMatchObject({ events: [], unsupportedControl: 'r9', terminal: false });
  });
});

describe('classifyClaudeTool', () => {
  it.each([
    ['Read', 'low'],
    ['Grep', 'low'],
    ['Glob', 'low'],
    ['Bash', 'high'],
    ['PowerShell', 'high'],
    ['Write', 'high'],
    ['Edit', 'high'],
    ['WebFetch', 'medium'],
    ['mcp__majarra__anything', 'medium'],
  ] as const)('%s is %s risk', (tool, risk) => {
    expect(classifyClaudeTool(tool)).toBe(risk);
  });
});
