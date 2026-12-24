import { describe, expect, it } from 'vitest';
import { renderHook, waitFor } from '@testing-library/react';
import type { ThreadSummary } from '../src/bridge';
import { useBotSpend } from '../src/galaxy/useBotSpend';
import { createMockBridge } from '../src/mockBridge';
import type { UsageRun } from '../src/usage/api';
import { sampleUsage } from '../src/usage/sampleUsage';

// P2-F1: today's spend per bot for the galaxy, from usage.runs. Each run counts for the bot that
// ran it (its own botId, P2-Q1), else the thread's bot, so a room's runs go to its members.

const BOT_THREAD = '5b0f7a3e-1c2d-4e5f-8a9b-0c1d2e3f4a01';
const ROOM_THREAD = '5b0f7a3e-1c2d-4e5f-8a9b-0c1d2e3f4a02';
const PLAIN_THREAD = '5b0f7a3e-1c2d-4e5f-8a9b-0c1d2e3f4a03';
const OLD_THREAD = '5b0f7a3e-1c2d-4e5f-8a9b-0c1d2e3f4a04';

const now = new Date();
const today = now.toISOString();
const yesterday = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1, 12).toISOString();

const template = Object.values(sampleUsage(['t'], now).runs)[0]?.[0] as UsageRun;
let n = 0;
// A run with no cost is `unknown` (P3-B11): main never sends a reported cost of null.
const run = (over: Partial<UsageRun>): UsageRun => ({
  ...template,
  runId: `run-${++n}`,
  startedAt: today,
  engine: 'anthropic',
  costStatus: over.costUsd === null ? 'unknown' : 'reported',
  ...over,
});

const thread = (id: string, over: Partial<ThreadSummary> = {}): ThreadSummary => ({
  id,
  title: id,
  createdAt: today,
  updatedAt: today,
  ...over,
});

function spendOf(threads: ThreadSummary[], runs: Record<string, UsageRun[]>) {
  const bridge = createMockBridge({ threads, usage: { runs, daily: () => [] } });
  return renderHook(() => useBotSpend(bridge, threads));
}

describe('useBotSpend', () => {
  it("counts a room thread's runs for the member that ran each one", async () => {
    const threads = [thread(BOT_THREAD, { botId: 'b1' }), thread(ROOM_THREAD, { roomId: 'r1' })];
    const { result } = spendOf(threads, {
      [BOT_THREAD]: [run({ costUsd: 0.1 })],
      [ROOM_THREAD]: [run({ botId: 'b1', costUsd: 0.25 }), run({ botId: 'b2', costUsd: 0.5 }), run({ botId: 'b2', costUsd: 0.05 })],
    });
    await waitFor(() => expect(result.current.size).toBe(2));
    expect(result.current.get('b1')).toBeCloseTo(0.35);
    expect(result.current.get('b2')).toBeCloseTo(0.55);
  });

  it("falls back to the thread's bot for a run without its own (older mains), and the run's own bot wins", async () => {
    const threads = [thread(BOT_THREAD, { botId: 'b1' })];
    const { result } = spendOf(threads, {
      [BOT_THREAD]: [run({ costUsd: 0.2 }), run({ botId: null, costUsd: 0.3 }), run({ botId: 'b3', costUsd: 0.4 })],
    });
    await waitFor(() => expect(result.current.size).toBe(2));
    expect(result.current.get('b1')).toBeCloseTo(0.5);
    expect(result.current.get('b3')).toBeCloseTo(0.4);
  });

  it('leaves out runs before today, runs with no cost, runs no bot ran, and threads not touched today', async () => {
    const threads = [
      thread(ROOM_THREAD, { roomId: 'r1' }),
      thread(PLAIN_THREAD),
      thread(OLD_THREAD, { botId: 'b1', updatedAt: yesterday }),
    ];
    const { result } = spendOf(threads, {
      [ROOM_THREAD]: [
        run({ botId: 'b2', costUsd: 0.5, startedAt: yesterday }),
        run({ botId: 'b2', costUsd: null }),
        run({ botId: null, costUsd: 0.7 }),
        run({ botId: 'b2', costUsd: 0.125 }),
      ],
      [PLAIN_THREAD]: [run({ botId: null, costUsd: 0.9 })],
      [OLD_THREAD]: [run({ costUsd: 0.6 })],
    });
    await waitFor(() => expect(result.current.size).toBe(1));
    expect([...result.current]).toEqual([['b2', 0.125]]);
  });

  it('counts only runs billed to the person’s own key: a plan’s run shows no money', async () => {
    const threads = [thread(BOT_THREAD, { botId: 'b1' }), thread(ROOM_THREAD, { roomId: 'r1' })];
    const { result } = spendOf(threads, {
      [BOT_THREAD]: [run({ costUsd: 0.2 }), run({ engine: 'claude', costUsd: 0.7 })],
      [ROOM_THREAD]: [run({ botId: 'b2', engine: 'codex', costUsd: 0.3 })],
    });
    await waitFor(() => expect(result.current.size).toBe(1));
    expect([...result.current]).toEqual([['b1', 0.2]]);
  });
});
