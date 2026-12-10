import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import type { EngineEvent } from '@majarra/shared';
import { EngineInputError } from '@majarra/core';
import { CLAUDE_TOOLS, createClaudeEngine } from '../src/claude-engine.js';

/** core's replay of recorded Claude Code streams, spoken over the real stdio protocol. */
const REPLAY = fileURLToPath(
  new URL('../../../../packages/core/test/fixtures/claude/replay-claude.mjs', import.meta.url),
);
const replay = { command: process.execPath, prefixArgs: [REPLAY] };
const MCP = '{"mcpServers":{}}';

async function collect(it: AsyncIterable<EngineEvent>, onEach?: (e: EngineEvent) => Promise<void>): Promise<EngineEvent[]> {
  const out: EngineEvent[] = [];
  for await (const e of it) {
    out.push(e);
    await onEach?.(e);
  }
  return out;
}

describe('createClaudeEngine (P1-B6b)', () => {
  it('is the claude engine', () => {
    expect(createClaudeEngine({ resolve: () => null, mcpConfig: MCP }).id).toBe('claude');
  });

  it('offers only built-in tools, never an MCP wildcard', () => {
    expect(CLAUDE_TOOLS).toEqual(['Read', 'Glob', 'Grep', 'Bash', 'Edit', 'Write']);
  });

  it('with no CLI installed, the run ends with one ENGINE_CRASHED error instead of throwing', async () => {
    const engine = createClaudeEngine({ resolve: () => null, mcpConfig: MCP });
    const events = await collect(engine.start({ runId: 'r1', prompt: 'hi' }, new AbortController().signal));
    expect(events).toEqual([
      { type: 'error', runId: 'r1', seq: 0, code: 'ENGINE_CRASHED', message: 'Claude Code is not installed', retryable: false },
    ]);
  });

  it('runs the resolved CLI and streams its events', async () => {
    const engine = createClaudeEngine({ resolve: () => replay, mcpConfig: MCP });
    const events = await collect(engine.start({ runId: 'r1', prompt: 'plain' }, new AbortController().signal));
    expect(events.at(-1)).toMatchObject({ type: 'result', status: 'completed' });
    expect(events.map((e) => e.seq)).toEqual(events.map((_, i) => i));
  });

  it('routes an approval decision to the live run, and reports the finished tool', async () => {
    const engine = createClaudeEngine({ resolve: () => replay, mcpConfig: MCP });
    const results: [string, string][] = [];
    const events = await collect(
      engine.start(
        { runId: 'r1', prompt: 'approval', onToolResult: (id, status) => results.push([id, status]) },
        new AbortController().signal,
      ),
      async (e) => {
        if (e.type === 'approval_request') await engine.send('r1', { type: 'approval_decision', approvalId: e.approvalId, decision: 'approve' });
      },
    );
    const call = events.find((e) => e.type === 'tool_call');
    expect(call?.type === 'tool_call' && call.name).toBe('Bash');
    expect(results).toEqual([[call?.type === 'tool_call' ? call.toolCallId : '', 'done']]);
    expect(events.at(-1)).toMatchObject({ type: 'result', status: 'completed' });
  });

  it('send to an unknown run rejects with UNKNOWN_RUN', async () => {
    const engine = createClaudeEngine({ resolve: () => replay, mcpConfig: MCP });
    await expect(engine.send('nope', { type: 'approval_decision', approvalId: 'a', decision: 'deny' })).rejects.toBeInstanceOf(
      EngineInputError,
    );
  });

  it('resolves the CLI on every run, so an install after launch is picked up', async () => {
    let calls = 0;
    const engine = createClaudeEngine({
      resolve: () => {
        calls += 1;
        return calls === 1 ? null : replay;
      },
      mcpConfig: MCP,
    });
    const first = await collect(engine.start({ runId: 'r1', prompt: 'plain' }, new AbortController().signal));
    const second = await collect(engine.start({ runId: 'r2', prompt: 'plain' }, new AbortController().signal));
    expect(first[0]).toMatchObject({ type: 'error', code: 'ENGINE_CRASHED' });
    expect(second.at(-1)).toMatchObject({ type: 'result', status: 'completed' });
  });
});
