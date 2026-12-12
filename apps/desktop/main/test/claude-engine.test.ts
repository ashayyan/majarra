import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import type { EngineEvent } from '@majarra/shared';
import { EngineInputError, type EngineAdapter, type TelemetrySink } from '@majarra/core';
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

const engines: EngineAdapter[] = [];
const make = (options: Parameters<typeof createClaudeEngine>[0]): EngineAdapter => {
  const engine = createClaudeEngine(options);
  engines.push(engine);
  return engine;
};
afterEach(async () => {
  await Promise.all(engines.splice(0).map((e) => e.closeAll?.()));
});

const alive = (pid: number): boolean => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

const echoPid = (events: readonly EngineEvent[]): number => {
  const text = events.map((e) => (e.type === 'text_delta' ? e.text : '')).join('');
  return (JSON.parse(text.slice('ECHO'.length)) as { pid: number }).pid;
};

describe('createClaudeEngine (P1-B6b)', () => {
  it('is the claude engine', () => {
    expect(createClaudeEngine({ resolve: () => null, mcpConfig: MCP }).id).toBe('claude');
  });

  it('offers only built-in tools, never an MCP wildcard', () => {
    // P8-F2: TodoWrite feeds the chat's checklist card; AskUserQuestion its clarify card.
    expect(CLAUDE_TOOLS).toEqual(['Read', 'Glob', 'Grep', 'Bash', 'Edit', 'Write', 'TodoWrite', 'AskUserQuestion']);
  });

  it('with no CLI installed, the run ends with one ENGINE_CRASHED error instead of throwing', async () => {
    const engine = make({ resolve: () => null, mcpConfig: MCP });
    const events = await collect(engine.start({ runId: 'r1', threadId: 't1', prompt: 'hi' }, new AbortController().signal));
    expect(events).toEqual([
      { type: 'error', runId: 'r1', seq: 0, code: 'ENGINE_CRASHED', message: 'Claude Code is not installed', retryable: false },
    ]);
  });

  it('runs the resolved CLI and streams its events', async () => {
    const engine = make({ resolve: () => replay, mcpConfig: MCP });
    const events = await collect(engine.start({ runId: 'r1', threadId: 't1', prompt: 'plain' }, new AbortController().signal));
    expect(events.at(-1)).toMatchObject({ type: 'result', status: 'completed' });
    expect(events.map((e) => e.seq)).toEqual(events.map((_, i) => i));
  });

  it('routes an approval decision to the live run, and reports the finished tool', async () => {
    const engine = make({ resolve: () => replay, mcpConfig: MCP });
    const results: [string, string][] = [];
    const events = await collect(
      engine.start(
        { runId: 'r1', threadId: 't1', prompt: 'approval', onToolResult: (id, status) => results.push([id, status]) },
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
    const engine = make({ resolve: () => replay, mcpConfig: MCP });
    await expect(engine.send('nope', { type: 'approval_decision', approvalId: 'a', decision: 'deny' })).rejects.toBeInstanceOf(
      EngineInputError,
    );
  });

  it('resolves the CLI on every run, so an install after launch is picked up', async () => {
    let calls = 0;
    const engine = make({
      resolve: () => {
        calls += 1;
        return calls === 1 ? null : replay;
      },
      mcpConfig: MCP,
    });
    const first = await collect(engine.start({ runId: 'r1', threadId: 't1', prompt: 'plain' }, new AbortController().signal));
    const second = await collect(engine.start({ runId: 'r2', threadId: 't1', prompt: 'plain' }, new AbortController().signal));
    expect(first[0]).toMatchObject({ type: 'error', code: 'ENGINE_CRASHED' });
    expect(second.at(-1)).toMatchObject({ type: 'result', status: 'completed' });
  });

  it('gives each CLI process a telemetry lease and tells it the run (P0-B6)', async () => {
    const runs: (string | null)[] = [];
    let leases = 0;
    const telemetry: TelemetrySink = {
      lease: () => {
        leases += 1;
        return { endpoint: 'http://127.0.0.1:9', token: 't', setRun: (r) => runs.push(r), revoke: () => undefined };
      },
    };
    const engine = make({ resolve: () => replay, mcpConfig: MCP, telemetry });
    await collect(engine.start({ runId: 'r1', threadId: 't1', prompt: 'plain' }, new AbortController().signal));
    expect(leases).toBe(1);
    expect(runs).toEqual(['r1']);
  });

  it('keeps one warm CLI per thread: the 2nd message goes to the same process (P1.5-B1)', async () => {
    const engine = make({ resolve: () => replay, mcpConfig: MCP });
    const signal = new AbortController().signal;
    const one = echoPid(await collect(engine.start({ runId: 'r1', threadId: 't1', prompt: 'echo one' }, signal)));
    const two = echoPid(await collect(engine.start({ runId: 'r2', threadId: 't1', prompt: 'echo two' }, signal)));
    expect(two).toBe(one);
  });

  it('prewarm starts the thread\'s CLI and the next message reuses it (P1.5-B4)', async () => {
    const engine = make({ resolve: () => replay, mcpConfig: MCP });
    await expect(engine.prewarm?.({ threadId: 't1', instructions: 'role' })).resolves.toBe(true);
    const signal = new AbortController().signal;
    const events = await collect(engine.start({ runId: 'r1', threadId: 't1', prompt: 'echo one', instructions: 'role' }, signal));
    const echo = JSON.parse(events.map((e) => (e.type === 'text_delta' ? e.text : '')).join('').slice(4)) as { turn: number };
    // The prewarmed process took the turn as its first: no prompt was written before it.
    expect(echo.turn).toBe(1);
  });

  it('prewarm with no CLI installed is false, never a throw', async () => {
    const engine = make({ resolve: () => null, mcpConfig: MCP });
    await expect(engine.prewarm?.({ threadId: 't1' })).resolves.toBe(false);
  });

  it('closeAll kills every warm CLI (kill switch / app quit)', async () => {
    const engine = make({ resolve: () => replay, mcpConfig: MCP });
    const signal = new AbortController().signal;
    const pid = echoPid(await collect(engine.start({ runId: 'r1', threadId: 't1', prompt: 'echo one' }, signal)));
    expect(alive(pid)).toBe(true);
    await engine.closeAll?.();
    const until = Date.now() + 1_000;
    while (alive(pid) && Date.now() < until) await new Promise((r) => setTimeout(r, 20));
    expect(alive(pid)).toBe(false);
  });
});
