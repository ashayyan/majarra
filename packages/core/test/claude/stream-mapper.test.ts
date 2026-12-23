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
      { type: 'text_delta', text: 'Hi there, hello from Majarra' },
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

  it("reads a rate_limit_event's plan window as a plan reading, never as an engine event (P3-B12)", () => {
    const mapper = new ClaudeStreamMapper();
    // As recorded in the fixtures (CLI 2.1.x): the 5-hour window is the one named.
    const allowed = mapper.map(fixture('plain.jsonl')[2] ?? '');
    expect(allowed.events).toEqual([]);
    expect(allowed.terminal).toBe(false);
    expect(allowed.planReading).toEqual({ usedPercent: 27, windowMins: 300, resetsAt: 1_796_909_400_000, limited: false });
    // Out of room: the rejected window is the one that counts, with its reset.
    const rejected = mapper.map(
      JSON.stringify({
        type: 'rate_limit_event',
        rate_limit_info: {
          status: 'rejected',
          resetsAt: 1_796_909_400,
          rateLimitType: 'seven_day',
          unifiedWindows: {
            five_hour: { utilization: 0.4, resetsAt: 1_796_900_000, status: 'allowed' },
            seven_day: { utilization: 1, resetsAt: 1_797_000_000, status: 'rejected' },
          },
        },
      }),
    );
    expect(rejected.planReading).toEqual({ usedPercent: 100, windowMins: 10_080, resetsAt: 1_797_000_000_000, limited: true });
    // A bare line (older CLI) still says only what it has.
    expect(mapper.map(JSON.stringify({ type: 'rate_limit_event', rate_limit_info: { status: 'rejected' } })).planReading).toEqual({
      usedPercent: null,
      windowMins: null,
      resetsAt: null,
      limited: true,
    });
    expect(mapper.map(JSON.stringify({ type: 'rate_limit_event' })).planReading).toBeUndefined();
  });

  it('splits text longer than the schema limit into several deltas', () => {
    const text = 'é'.repeat(64_000 * 2 + 10);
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

  it('AskUserQuestion is never an approval card: the adapter hands it back to the person (P8-F2)', () => {
    const line = JSON.stringify({
      type: 'control_request',
      request_id: 'r5',
      request: { subtype: 'can_use_tool', tool_name: 'AskUserQuestion', tool_use_id: 't5', input: { questions: [] } },
    });
    const [result] = mapAll([line]).results;
    expect(result).toEqual({ events: [], terminal: false, askPerson: 'r5' });
  });

  it('flags other control requests as unsupported so the adapter can refuse them', () => {
    const line = JSON.stringify({ type: 'control_request', request_id: 'r9', request: { subtype: 'mcp_message' } });
    const [result] = mapAll([line]).results;
    expect(result).toMatchObject({ events: [], unsupportedControl: 'r9', terminal: false });
  });
});

describe('ClaudeStreamMapper with --include-partial-messages (P1.5-B2)', () => {
  const lines = fixture('partial.jsonl');
  const texts = (events: readonly EngineEventBody[]): string[] =>
    events.flatMap((e) => (e.type === 'text_delta' ? [e.text] : []));
  const streamEvent = (event: Record<string, unknown>): string =>
    JSON.stringify({ type: 'stream_event', event, session_id: 's', parent_tool_use_id: null });
  const textDelta = (text: string, index = 0): string =>
    streamEvent({ type: 'content_block_delta', index, delta: { type: 'text_delta', text } });

  it('emits the first text_delta from a stream_event, before the assistant line arrives', () => {
    const { results } = mapAll(lines);
    const firstText = results.findIndex((r) => r.events.some((e) => e.type === 'text_delta'));
    const firstAssistant = lines.findIndex((l) => (JSON.parse(l) as { type: string }).type === 'assistant');
    expect(firstText).toBeGreaterThanOrEqual(0);
    expect(JSON.parse(lines[firstText] ?? '{}')).toMatchObject({ type: 'stream_event' });
    expect(firstText).toBeLessThan(firstAssistant);
  });

  it('joined deltas equal the final text exactly once: the assistant line repeats nothing', () => {
    const { events, results } = mapAll(lines);
    expect(texts(events).join('')).toBe('I will read the file first.' + 'The file says: majarra notes');
    lines.forEach((l, i) => {
      if ((JSON.parse(l) as { type: string }).type === 'assistant') {
        expect(results[i]?.events.some((e) => e.type === 'text_delta')).toBe(false);
      }
    });
  });

  it('still maps the tool call from the assistant line, and tool results, usage and result as before', () => {
    const { events, results } = mapAll(lines);
    expect(events.filter((e) => e.type === 'tool_call')).toEqual([
      {
        type: 'tool_call',
        toolCallId: 'toolu_01Kp7wQx3RfZ9sVb2nTyLc4M',
        name: 'Read',
        input: { file_path: 'C:/Users/majarra/work/note.txt' },
      },
    ]);
    expect(results.flatMap((r) => r.toolResults ?? [])).toEqual([
      { toolCallId: 'toolu_01Kp7wQx3RfZ9sVb2nTyLc4M', status: 'done' },
    ]);
    const types = events.map((e) => e.type);
    expect(types.indexOf('tool_call')).toBeGreaterThan(types.indexOf('text_delta'));
    expect(types.slice(-2)).toEqual(['usage', 'result']);
    expect(results.filter((r) => r.terminal)).toHaveLength(1);
  });

  it('ignores message_start, content_block_start/stop, input_json_delta, message_delta and message_stop', () => {
    const lines = [
      streamEvent({ type: 'message_start', message: { id: 'm1', content: [] } }),
      streamEvent({ type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } }),
      streamEvent({ type: 'content_block_start', index: 1, content_block: { type: 'tool_use', id: 't', name: 'Read', input: {} } }),
      streamEvent({ type: 'content_block_delta', index: 1, delta: { type: 'input_json_delta', partial_json: '{"a"' } }),
      streamEvent({ type: 'content_block_delta', index: 2, delta: { type: 'thinking_delta', thinking: 'hmm' } }),
      streamEvent({ type: 'content_block_delta', index: 2, delta: { type: 'signature_delta', signature: 'x' } }),
      streamEvent({ type: 'content_block_stop', index: 0 }),
      streamEvent({ type: 'message_delta', delta: { stop_reason: 'end_turn' }, usage: { output_tokens: 3 } }),
      streamEvent({ type: 'message_stop' }),
      streamEvent({ type: 'something_new' }),
      JSON.stringify({ type: 'stream_event' }),
      JSON.stringify({ type: 'stream_event', event: 'nope' }),
      streamEvent({ type: 'content_block_delta', index: 0, delta: { type: 'text_delta' } }),
      streamEvent({ type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: '' } }),
    ];
    const { events, results } = mapAll(lines);
    expect(events).toEqual([]);
    expect(results.every((r) => !r.terminal)).toBe(true);
  });

  it('splits a delta longer than the schema limit into several text_delta events', () => {
    const text = 'é'.repeat(64_000 + 5);
    const { events } = mapAll([
      streamEvent({ type: 'message_start', message: { id: 'm1' } }),
      textDelta(text),
    ]);
    expect(texts(events).map((t) => t.length)).toEqual([64_000, 5]);
    expect(texts(events).join('')).toBe(text);
  });

  it('a message that streamed no text deltas keeps its text from the assistant line', () => {
    const { events } = mapAll([
      streamEvent({ type: 'message_start', message: { id: 'm1' } }),
      textDelta('streamed'),
      JSON.stringify({ type: 'assistant', message: { id: 'm1', content: [{ type: 'text', text: 'streamed' }] } }),
      streamEvent({ type: 'message_start', message: { id: 'm2' } }),
      JSON.stringify({ type: 'assistant', message: { id: 'm2', content: [{ type: 'text', text: 'whole' }] } }),
      JSON.stringify({ type: 'assistant', message: { content: [{ type: 'text', text: 'no id' }] } }),
    ]);
    expect(texts(events)).toEqual(['streamed', 'whole', 'no id']);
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

describe('ClaudeStreamMapper cost on a warm process (total_cost_usd is a running total)', () => {
  const costOf = (r: MapResult): number | undefined =>
    (r.events.find((e) => e.type === 'usage') as Extract<EngineEventBody, { type: 'usage' }> | undefined)?.costUsd;
  const line = (total: number): string =>
    resultLine({ total_cost_usd: total, usage: { input_tokens: 5, output_tokens: 7 } });

  it('the first turn of a process reports the total as-is', () => {
    const r = new ClaudeStreamMapper().map(line(0.25));
    expect(costOf(r)).toBe(0.25);
    expect(r.costTotalUsd).toBe(0.25);
  });

  it('a later turn reports total minus the previous total; tokens stay as reported', () => {
    const r = new ClaudeStreamMapper({ costBaselineUsd: 0.25 }).map(line(0.75));
    expect(costOf(r)).toBeCloseTo(0.5, 12);
    expect(r.events[0]).toMatchObject({ inputTokens: 5, outputTokens: 7 });
    expect(r.costTotalUsd).toBe(0.75);
  });

  it('a total below the baseline is a new baseline: the value as-is, never negative', () => {
    const r = new ClaudeStreamMapper({ costBaselineUsd: 0.75 }).map(line(0.1));
    expect(costOf(r)).toBe(0.1);
    expect(r.costTotalUsd).toBe(0.1);
  });

  it('a failed turn that spent tokens is charged its share too', () => {
    const r = new ClaudeStreamMapper({ costBaselineUsd: 1 }).map(
      resultLine({ subtype: 'error_during_execution', is_error: true, total_cost_usd: 1.5, usage: { input_tokens: 3 } }),
    );
    expect(costOf(r)).toBeCloseTo(0.5, 12);
    expect(r.costTotalUsd).toBe(1.5);
  });
});

