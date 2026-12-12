import type { EngineEvent } from '@majarra/shared';
import { describe, expect, it } from 'vitest';
import { withWorktreeTurns } from '../../src/coding/worktree-turns.js';
import type { EngineAdapter, EngineRunRequest } from '../../src/engines/types.js';

const request = { runId: 'r1', threadId: 't1', prompt: 'hi', history: [] } as unknown as EngineRunRequest;

function engine(order: string[]): EngineAdapter {
  return {
    id: 'claude',
    detect: () => Promise.resolve({ state: 'ready', version: 'x' }),
    send: () => Promise.resolve(),
    engineIdFor: (e) => e ?? 'claude',
    async *start(r): AsyncGenerator<EngineEvent> {
      order.push('engine');
      yield { runId: r.runId, seq: 0, type: 'text_delta', text: 'ok' };
    },
  };
}

async function drain(events: AsyncIterable<EngineEvent>): Promise<EngineEvent[]> {
  const out: EngineEvent[] = [];
  for await (const e of events) out.push(e);
  return out;
}

describe('withWorktreeTurns (P7-B4)', () => {
  it('snapshots the chat’s copy before the engine starts its turn', async () => {
    const order: string[] = [];
    const wrapped = withWorktreeTurns(engine(order), {
      turnStarted: async (threadId, runId) => {
        await new Promise((r) => setTimeout(r, 10));
        order.push(`snapshot ${threadId} ${runId}`);
      },
    });
    const events = await drain(wrapped.start(request, new AbortController().signal));
    expect(order).toEqual(['snapshot t1 r1', 'engine']);
    expect(events).toHaveLength(1);
    expect(wrapped.engineIdFor?.('codex')).toBe('codex');
    expect(wrapped.prewarm).toBeUndefined();
  });

  it('never holds a turn longer than the wait, nor stops it on a failed snapshot', async () => {
    const order: string[] = [];
    const slow = withWorktreeTurns(engine(order), { turnStarted: () => new Promise(() => undefined) }, 20);
    expect(await drain(slow.start(request, new AbortController().signal))).toHaveLength(1);
    const failing = withWorktreeTurns(engine(order), { turnStarted: () => Promise.reject(new Error('git')) });
    expect(await drain(failing.start(request, new AbortController().signal))).toHaveLength(1);
    expect(order).toEqual(['engine', 'engine']);
  });
});
