/**
 * Shared engine contract (P1-B1). Every adapter runs this suite against its own
 * recorded streams: FakeEngine now, Claude (P1-B2), Codex and API adapters later.
 */
import { isTerminalEvent, parseEngineEvent, type EngineEvent, type TeamEffort } from '@majarra/shared';
import { afterEach, describe, expect, it } from 'vitest';
import {
  CANCEL_DEADLINE_MS,
  EngineInputError,
  type EngineAdapter,
  type EngineRunRequest,
  type HistoryTurn,
} from '../../src/engines/types.js';

/** Prompt that makes the adapter replay each recorded scenario. */
export interface ContractScenarios {
  readonly plain: string;
  readonly toolCall: string;
  readonly approval: string;
  readonly error: string;
  readonly slow: string;
}

type OnEvent = (event: EngineEvent, run: { abort: () => void }) => void | Promise<void>;

let counter = 0;
const nextRunId = (): string => `contract-${++counter}`;

export interface CollectOptions {
  runId?: string;
  /** Default: a thread of its own per run. */
  threadId?: string;
  history?: readonly HistoryTurn[];
  instructions?: string;
  model?: string;
  /** EngineRunRequest.effort (model teams). */
  effort?: TeamEffort;
  askEveryTool?: boolean;
  /** EngineRunRequest.fresh (P3-Q1): another engine answered on the thread since this one did. */
  fresh?: boolean;
  /** Work the prompt as a goal (EngineRunRequest.goal); the objective is the prompt. */
  goal?: boolean;
  signal?: AbortController;
  onEvent?: OnEvent;
  onToolResult?: (toolCallId: string, status: 'done' | 'error') => void;
  /** EngineRunRequest.access, onToolOutput, onContext and pictures. */
  access?: EngineRunRequest['access'];
  onToolOutput?: EngineRunRequest['onToolOutput'];
  onContext?: EngineRunRequest['onContext'];
  pictures?: EngineRunRequest['pictures'];
  /** Anything else the request carries. */
  request?: Partial<EngineRunRequest>;
}

export async function collect(engine: EngineAdapter, prompt: string, opts: CollectOptions = {}): Promise<EngineEvent[]> {
  const controller = opts.signal ?? new AbortController();
  const runId = opts.runId ?? nextRunId();
  const request: EngineRunRequest = {
    runId,
    threadId: opts.threadId ?? `thread-${runId}`,
    prompt,
    ...(opts.history !== undefined && { history: opts.history }),
    ...(opts.instructions !== undefined && { instructions: opts.instructions }),
    ...(opts.model !== undefined && { model: opts.model }),
    ...(opts.effort !== undefined && { effort: opts.effort }),
    ...(opts.askEveryTool !== undefined && { askEveryTool: opts.askEveryTool }),
    ...(opts.fresh === true && { fresh: true }),
    ...(opts.goal === true && { goal: { objective: prompt } }),
    ...(opts.onToolResult !== undefined && { onToolResult: opts.onToolResult }),
    ...(opts.access !== undefined && { access: opts.access }),
    ...(opts.onToolOutput !== undefined && { onToolOutput: opts.onToolOutput }),
    ...(opts.onContext !== undefined && { onContext: opts.onContext }),
    ...(opts.pictures !== undefined && { pictures: opts.pictures }),
    ...opts.request,
  };
  const events: EngineEvent[] = [];
  for await (const event of engine.start(request, controller.signal)) {
    events.push(event);
    await opts.onEvent?.(event, { abort: () => controller.abort() });
  }
  return events;
}

export function expectWellFormed(events: readonly EngineEvent[], runId?: string): void {
  expect(events.length).toBeGreaterThan(0);
  events.forEach((event, i) => {
    const parsed = parseEngineEvent(event);
    expect(parsed.ok, `event ${i} fails the schema: ${JSON.stringify(event)}`).toBe(true);
    expect(event.seq).toBe(i);
    expect(event.runId).toBe(runId ?? events[0]?.runId);
  });
  const terminals = events.filter(isTerminalEvent);
  expect(terminals).toHaveLength(1);
  expect(isTerminalEvent(events.at(-1) as EngineEvent)).toBe(true);
}

const nextEventWithin = async <T>(p: Promise<T>, ms: number): Promise<T | 'timeout'> =>
  Promise.race([p, new Promise<'timeout'>((r) => setTimeout(() => r('timeout'), ms))]);

export function runEngineContract(
  name: string,
  createEngine: () => EngineAdapter,
  prompts: ContractScenarios,
): void {
  describe(`engine contract: ${name}`, () => {
    // Adapters may keep warm processes after a turn (ADR 0001); close them after each test.
    const created: EngineAdapter[] = [];
    const create = (): EngineAdapter => {
      const engine = createEngine();
      created.push(engine);
      return engine;
    };
    afterEach(async () => {
      await Promise.all(created.splice(0).map((e) => e.closeAll?.()));
    });

    it('detect() returns a schema-valid state', async () => {
      const { engineDetectSchema } = await import('@majarra/shared');
      expect(engineDetectSchema.safeParse(await create().detect()).success).toBe(true);
    });

    it('plain reply: text deltas, then result completed', async () => {
      const runId = nextRunId();
      const events = await collect(create(), prompts.plain, { runId });
      expectWellFormed(events, runId);
      expect(events.some((e) => e.type === 'text_delta')).toBe(true);
      expect(events.at(-1)).toMatchObject({ type: 'result', status: 'completed' });
    });

    it('tool call: emits tool_call before the terminal event', async () => {
      const events = await collect(create(), prompts.toolCall);
      expectWellFormed(events);
      expect(events.some((e) => e.type === 'tool_call')).toBe(true);
    });

    it('error: ends with exactly one error event', async () => {
      const events = await collect(create(), prompts.error);
      expectWellFormed(events);
      expect(events.at(-1)?.type).toBe('error');
    });

    it('usage events, when present, come before the terminal event', async () => {
      for (const prompt of [prompts.plain, prompts.toolCall]) {
        const events = await collect(create(), prompt);
        const last = events.length - 1;
        events.forEach((e, i) => {
          if (e.type === 'usage') expect(i).toBeLessThan(last);
        });
      }
    });

    it('approval: the run waits for a decision, and deny ends it without running the tool', async () => {
      const engine = create();
      const runId = nextRunId();
      const controller = new AbortController();
      const iter = engine.start({ runId, threadId: `thread-${runId}`, prompt: prompts.approval }, controller.signal)[Symbol.asyncIterator]();
      const seen: EngineEvent[] = [];
      for (;;) {
        const { value, done } = await iter.next();
        expect(done).toBe(false);
        seen.push(value as EngineEvent);
        if ((value as EngineEvent).type === 'approval_request') break;
      }
      const request = seen.at(-1) as Extract<EngineEvent, { type: 'approval_request' }>;
      const pending = iter.next();
      expect(await nextEventWithin(pending, 150)).toBe('timeout');

      await engine.send(runId, { type: 'approval_decision', approvalId: request.approvalId, decision: 'deny' });
      for (let r = await pending; !r.done; r = await iter.next()) seen.push(r.value);
      expectWellFormed(seen, runId);
      const after = seen.slice(seen.indexOf(request) + 1);
      expect(after.some((e) => e.type === 'tool_call' && e.toolCallId === request.toolCallId)).toBe(false);
    });

    it('approval: approve lets the run complete', async () => {
      const engine = create();
      const runId = nextRunId();
      const events = await collect(engine, prompts.approval, {
        runId,
        onEvent: async (e) => {
          if (e.type === 'approval_request') {
            await engine.send(runId, { type: 'approval_decision', approvalId: e.approvalId, decision: 'approve' });
          }
        },
      });
      expectWellFormed(events, runId);
      expect(events.at(-1)).toMatchObject({ type: 'result', status: 'completed' });
    });

    it(`cancel: aborting mid-stream ends with result cancelled within ${CANCEL_DEADLINE_MS} ms`, async () => {
      let abortedAt = 0;
      const events = await collect(create(), prompts.slow, {
        onEvent: (e, run) => {
          if (e.seq === 0) {
            abortedAt = performance.now();
            run.abort();
          }
        },
      });
      const elapsed = performance.now() - abortedAt;
      expectWellFormed(events);
      expect(events.at(-1)).toMatchObject({ type: 'result', status: 'cancelled' });
      expect(elapsed).toBeLessThan(CANCEL_DEADLINE_MS);
    });

    it('cancel: an already-aborted signal yields only result cancelled', async () => {
      const controller = new AbortController();
      controller.abort();
      const events = await collect(create(), prompts.plain, { signal: controller });
      expectWellFormed(events);
      expect(events).toHaveLength(1);
      expect(events[0]).toMatchObject({ type: 'result', status: 'cancelled', seq: 0 });
    });

    it('cancel: aborting while waiting for approval ends the run', async () => {
      const events = await collect(create(), prompts.approval, {
        onEvent: (e, run) => {
          if (e.type === 'approval_request') setTimeout(() => run.abort(), 20);
        },
      });
      expectWellFormed(events);
      expect(events.at(-1)).toMatchObject({ type: 'result', status: 'cancelled' });
    });

    it('concurrent runs keep their own runId and seq', async () => {
      const engine = create();
      const [a, b] = await Promise.all([
        collect(engine, prompts.plain, { runId: 'concurrent-a' }),
        collect(engine, prompts.toolCall, { runId: 'concurrent-b' }),
      ]);
      expectWellFormed(a, 'concurrent-a');
      expectWellFormed(b, 'concurrent-b');
    });

    it('multi-turn: turns on one thread run one after another, each its own well-formed run', async () => {
      const engine = create();
      const threadId = `thread-multi-${++counter}`;
      const first = await collect(engine, prompts.plain, { threadId, runId: `${threadId}-1` });
      const second = await collect(engine, prompts.toolCall, {
        threadId,
        runId: `${threadId}-2`,
        history: [
          { role: 'user', text: prompts.plain },
          { role: 'assistant', text: 'reply' },
        ],
      });
      const third = await collect(engine, prompts.plain, { threadId, runId: `${threadId}-3` });
      expectWellFormed(first, `${threadId}-1`);
      expectWellFormed(second, `${threadId}-2`);
      expectWellFormed(third, `${threadId}-3`);
      expect(third.at(-1)).toMatchObject({ type: 'result', status: 'completed' });
    });

    it('multi-turn: a second turn on a busy thread is rejected with BUSY', async () => {
      const engine = create();
      const threadId = `thread-busy-${++counter}`;
      const controller = new AbortController();
      const run = engine.start({ runId: `${threadId}-1`, threadId, prompt: prompts.slow }, controller.signal);
      const iter = run[Symbol.asyncIterator]();
      await iter.next();
      await expect(collect(engine, prompts.plain, { threadId })).rejects.toMatchObject({
        name: 'EngineInputError',
        code: 'BUSY',
      });
      controller.abort();
      for (let r = await iter.next(); !r.done; r = await iter.next());
    });

    it('multi-turn: after a cancel the thread takes the next turn', async () => {
      const engine = create();
      const threadId = `thread-cancel-${++counter}`;
      const cancelled = await collect(engine, prompts.slow, {
        threadId,
        onEvent: (e, run) => {
          if (e.seq === 0) run.abort();
        },
      });
      expect(cancelled.at(-1)).toMatchObject({ type: 'result', status: 'cancelled' });
      const next = await collect(engine, prompts.plain, { threadId });
      expectWellFormed(next);
      expect(next.at(-1)).toMatchObject({ type: 'result', status: 'completed' });
    });

    it('send() rejects unknown runs and invalid input', async () => {
      const engine = create();
      await expect(
        engine.send('no-such-run', { type: 'approval_decision', approvalId: 'x', decision: 'deny' }),
      ).rejects.toMatchObject({ name: 'EngineInputError', code: 'UNKNOWN_RUN' });
      await expect(
        engine.send('no-such-run', { type: 'nope' } as never),
      ).rejects.toBeInstanceOf(EngineInputError);
    });
  });
}
