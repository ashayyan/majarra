import { describe, expect, it } from 'vitest';
import { ClaudeStreamMapper } from '../../src/engines/claude/stream-mapper.js';

const userLine = (content: unknown[]): string =>
  JSON.stringify({ type: 'user', message: { role: 'user', content } });

describe('ClaudeStreamMapper tool results (P1-B6b)', () => {
  it('reports a finished tool as done, with no engine event', () => {
    const r = new ClaudeStreamMapper().map(
      userLine([{ type: 'tool_result', tool_use_id: 'toolu_1', content: 'ok', is_error: false }]),
    );
    expect(r.events).toEqual([]);
    expect(r.terminal).toBe(false);
    expect(r.toolResults).toEqual([{ toolCallId: 'toolu_1', status: 'done' }]);
  });

  it('reports a failed tool as error', () => {
    const r = new ClaudeStreamMapper().map(
      userLine([
        { type: 'tool_result', tool_use_id: 'toolu_1', content: 'denied', is_error: true },
        { type: 'tool_result', tool_use_id: 'toolu_2', content: 'fine' },
      ]),
    );
    expect(r.toolResults).toEqual([
      { toolCallId: 'toolu_1', status: 'error' },
      { toolCallId: 'toolu_2', status: 'done' },
    ]);
  });

  it('ignores user lines without tool results, and blocks without an id', () => {
    const mapper = new ClaudeStreamMapper();
    expect(mapper.map(userLine([{ type: 'text', text: 'hi' }])).toolResults).toBeUndefined();
    expect(mapper.map(userLine([{ type: 'tool_result', content: 'x' }])).toolResults).toBeUndefined();
    expect(mapper.map(JSON.stringify({ type: 'user', message: 'plain' })).toolResults).toBeUndefined();
  });
});
