import {
  engineInputSchema,
  isTerminalEvent,
  parseEngineEvent,
  type EngineDetectResult,
  type EngineEvent,
  type EngineEventBody,
  type EngineInput,
} from '@majarra/shared';
import { LiveThreads, threadsOf } from './live-threads.js';
import { EngineInputError, type EngineAdapter, type EngineContextReading, type EngineRunRequest, type EngineTimingMark, type HistoryTurn } from './types.js';

type ApprovalBody = Extract<EngineEventBody, { type: 'approval_request' }>;

export type FakeStep =
  | { readonly kind: 'emit'; readonly event: EngineEventBody }
  | { readonly kind: 'delay'; readonly ms: number }
  /** The tool finished running; reported through `onToolResult`, never as an event. */
  | { readonly kind: 'tool_result'; readonly toolCallId: string; readonly status: 'done' | 'error' }
  /** A process milestone (P1.5-B5); reported through `onTiming`, never as an event. */
  | { readonly kind: 'timing'; readonly mark: EngineTimingMark }
  /** How full the context is; reported through `onContext`, never as an event. */
  | { readonly kind: 'context'; readonly reading: EngineContextReading }
  /** A piece of a running command's output; reported through `onToolOutput`, never as an event. */
  | { readonly kind: 'output'; readonly toolCallId: string; readonly chunk: string }
  /** P3-Q1: one text_delta saying what this thread's session remembers (fakeRecallText). */
  | { readonly kind: 'recall' }
  /**
   * P7-B1: a step boundary (as between tool calls) where a steerable engine reads the notes sent
   * since the last one: one text_delta each (fakeSteerText). Nothing without notes.
   */
  | { readonly kind: 'boundary' }
  | {
      readonly kind: 'approval';
      readonly request: ApprovalBody;
      readonly approved: FakeScript;
      readonly denied: FakeScript;
    };

/** A recorded stream: event bodies (no runId/seq), delays and approval gates. */
export type FakeScript = readonly FakeStep[];

const emit = (event: EngineEventBody): FakeStep => ({ kind: 'emit', event });
const delay = (ms: number): FakeStep => ({ kind: 'delay', ms });
const toolResult = (toolCallId: string, status: 'done' | 'error' = 'done'): FakeStep => ({
  kind: 'tool_result',
  toolCallId,
  status,
});
const timing = (mark: EngineTimingMark): FakeStep => ({ kind: 'timing', mark });
const done = emit({ type: 'result', status: 'completed' });

/**
 * P3-Q1: what the `recall` script says about the earlier messages its session remembers: how many,
 * and the first of the person's. A session that lost the thread (or never got it) says fewer.
 */
export function fakeRecallText(seen: readonly HistoryTurn[]): string {
  if (seen.length === 0) return 'My context: no earlier messages.';
  const first = seen.find((t) => t.role === 'user')?.text ?? '';
  return `My context: ${seen.length} earlier messages, the first is "${first}".`;
}

/** P7-B1: what a steerable FakeEngine says when it reads a note at a step boundary. */
export function fakeSteerText(note: string): string {
  return `\n(I read your note: "${note}")\n`;
}

/**
 * P7-Q1: the `stream` script's reply, cut into the small pieces a model streams (a few words, or a
 * line break). Built once: six sections, each a heading, a paragraph, a list and a code block.
 */
const STREAM_PIECES: readonly string[] = (() => {
  const words = 'this is one line of a long reply the bot writes slowly so we can measure how smooth the screen stays'.split(' ');
  const pieces: string[] = [];
  for (let section = 1; section <= 6; section += 1) {
    pieces.push(`\n## Section ${section}\n\n`);
    for (let i = 0; i < 40; i += 1) pieces.push(`${words[i % words.length]} `);
    pieces.push('\n');
    for (let item = 1; item <= 5; item += 1) pieces.push(`\n- Item ${item} `, 'with a short note', '.');
    pieces.push('\n\n```ts\n');
    for (let line = 1; line <= 8; line += 1) pieces.push(`const value${line} = ${line} * 2;`, '\n');
    pieces.push('```\n');
  }
  return pieces;
})();

/** What one turn of the `costed` script costs, in USD. */
export const COSTED_TURN_USD = 0.02;

export const FAKE_SCRIPTS = {
  plain: [
    emit({ type: 'text_delta', text: 'Hello! ' }),
    delay(5),
    emit({ type: 'text_delta', text: 'I am a test engine, and this is a short reply.' }),
    emit({ type: 'usage', inputTokens: 12, outputTokens: 9 }),
    done,
  ],
  tool_call: [
    emit({ type: 'text_delta', text: 'I will look at the folder.' }),
    emit({ type: 'tool_call', toolCallId: 'tc-list', name: 'list_files', input: { path: 'C:\\Users\\Public' } }),
    delay(5),
    emit({ type: 'text_delta', text: 'I found 3 files.' }),
    emit({ type: 'usage', inputTokens: 40, outputTokens: 15, cacheReadTokens: 30 }),
    done,
  ],
  approval: [
    emit({ type: 'text_delta', text: 'I need to run a command.' }),
    emit({ type: 'tool_call', toolCallId: 'tc-shell', name: 'shell', input: { command: 'dir' } }),
    {
      kind: 'approval',
      request: {
        type: 'approval_request',
        approvalId: 'ap-shell',
        toolCallId: 'tc-shell',
        tool: 'shell',
        summary: 'dir',
        risk: 'high',
      },
      approved: [
        toolResult('tc-shell'),
        emit({ type: 'text_delta', text: 'The command ran.' }),
        emit({ type: 'usage', inputTokens: 30, outputTokens: 10 }),
        done,
      ],
      denied: [emit({ type: 'text_delta', text: 'The command did not run.' }), done],
    },
  ],
  error: [
    emit({ type: 'text_delta', text: 'One moment…' }),
    emit({ type: 'error', code: 'RATE_LIMITED', message: 'Fake rate limit', retryable: true }),
  ],
  /**
   * A cold start with measurable gaps, for speed telemetry (P1.5-B5, P1.5-Q1). On a thread that
   * already had a turn the engine is warm, so the spawn and init marks are skipped (see FakeEngine).
   */
  timed: [
    timing('spawn'),
    delay(20),
    timing('init'),
    delay(20),
    emit({ type: 'text_delta', text: 'First word, ' }),
    delay(20),
    emit({ type: 'text_delta', text: 'then the rest.' }),
    emit({ type: 'usage', inputTokens: 5, outputTokens: 6, cacheReadTokens: 30, cacheWriteTokens: 5 }),
    delay(5),
    done,
  ],
  /**
   * A priced turn (P2-Q1): the usage carries a cost, like Claude's result, so per-bot spend, the
   * daily budget (P2-B5) and the per-bot cost breakdown can be driven end to end. Every turn costs
   * COSTED_TURN_USD.
   */
  costed: [
    emit({ type: 'text_delta', text: 'The task is done, ' }),
    delay(5),
    emit({ type: 'text_delta', text: 'and this is its cost.' }),
    emit({ type: 'usage', inputTokens: 20, outputTokens: 10, costUsd: COSTED_TURN_USD }),
    done,
  ],
  /** P3-Q1: the reply says what the thread's session remembers, so a lost context shows. */
  recall: [{ kind: 'recall' }, emit({ type: 'usage', inputTokens: 15, outputTokens: 7 }), done],
  /** AC8: the engine's sign-in expired, with the raw words a CLI prints (never shown to the person). */
  auth_expired: [
    emit({ type: 'error', code: 'AUTH_REQUIRED', message: 'OAuth token has expired. Please run /login', retryable: false }),
  ],
  /**
   * P7-B1 steering: a turn with a tool step long enough to write a note into; a steerable engine
   * reads the notes at the boundary after the tool and goes on.
   */
  steer: [
    emit({ type: 'text_delta', text: 'I am starting.' }),
    emit({ type: 'tool_call', toolCallId: 'tc-steer', name: 'list_files', input: { path: 'reports' } }),
    delay(1_000),
    toolResult('tc-steer'),
    { kind: 'boundary' },
    emit({ type: 'text_delta', text: 'I finished the work.' }),
    emit({ type: 'usage', inputTokens: 20, outputTokens: 8 }),
    done,
  ],
  slow: [...Array.from({ length: 20 }, () => [delay(50), emit({ type: 'text_delta', text: 'word ' })]).flat(), done],
  /**
   * P7-Q1: a long reply as a fast model sends it, about 100 small pieces a second for 4.5 s, with
   * headings, lists and a code block, so the UI performance budget can watch frames and typing
   * while several chats stream at once.
   */
  stream: [
    ...STREAM_PIECES.flatMap((text) => [delay(10), emit({ type: 'text_delta', text })]),
    emit({ type: 'usage', inputTokens: 40, outputTokens: STREAM_PIECES.length }),
    done,
  ],
  /** P8-F2: a checklist kept with TodoWrite, as Claude Code sends it; the chat shows the latest list as one card. */
  todo: [
    emit({ type: 'text_delta', text: 'I will put the work in a list.' }),
    emit({
      type: 'tool_call',
      toolCallId: 'tc-todo-1',
      name: 'TodoWrite',
      input: {
        todos: [
          { content: 'Read the notes', status: 'in_progress', activeForm: 'Reading the notes' },
          { content: 'Write the summary', status: 'pending', activeForm: 'Writing the summary' },
          { content: 'Send the summary', status: 'pending', activeForm: 'Sending the summary' },
        ],
      },
    }),
    toolResult('tc-todo-1'),
    delay(5),
    emit({
      type: 'tool_call',
      toolCallId: 'tc-todo-2',
      name: 'TodoWrite',
      input: {
        todos: [
          { content: 'Read the notes', status: 'completed', activeForm: 'Reading the notes' },
          { content: 'Write the summary', status: 'in_progress', activeForm: 'Writing the summary' },
          { content: 'Send the summary', status: 'pending', activeForm: 'Sending the summary' },
        ],
      },
    }),
    toolResult('tc-todo-2'),
    emit({ type: 'text_delta', text: 'I read the notes and am writing the summary now.' }),
    emit({ type: 'usage', inputTokens: 30, outputTokens: 12 }),
    done,
  ],
  /**
   * P8-F2: a question with choices, as Claude Code's AskUserQuestion sends it. Majarra never answers
   * it: the tool is refused with a note that the person answers next, and the turn ends.
   */
  clarify: [
    emit({ type: 'text_delta', text: 'One question before I start.' }),
    emit({
      type: 'tool_call',
      toolCallId: 'tc-ask',
      name: 'AskUserQuestion',
      input: {
        questions: [
          {
            question: 'Which format do you want for the report?',
            header: 'Format',
            multiSelect: false,
            options: [
              { label: 'Short summary', description: 'One page' },
              { label: 'Detailed report', description: 'With the tables' },
            ],
          },
        ],
      },
    }),
    toolResult('tc-ask', 'error'),
    emit({ type: 'usage', inputTokens: 20, outputTokens: 8 }),
    done,
  ],
} as const satisfies Record<string, FakeScript>;

export interface FakeEngineOptions {
  readonly scripts?: Readonly<Record<string, FakeScript>>;
  readonly detect?: EngineDetectResult;
  /**
   * P7-B1: takes notes (user_text) while a turn runs, like Codex's turn/steer, and reads them at
   * the script's next `boundary` step. Off (the default): user_text is UNSUPPORTED, like an
   * engine that can only take the next message after it finishes.
   */
  readonly steerable?: boolean;
}

type Decision = 'approve' | 'deny' | 'aborted';

interface RunState {
  waiting: { readonly approvalId: string; readonly resolve: (d: Decision) => void } | null;
  /** Notes sent since the last boundary (steerable only). */
  notes: string[];
}

type Outcome = 'terminal' | 'cancelled' | 'end';

function sleep(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    const timer = setTimeout(done, ms);
    function done(): void {
      clearTimeout(timer);
      signal.removeEventListener('abort', done);
      resolve();
    }
    signal.addEventListener('abort', done, { once: true });
  });
}

/**
 * Scripted engine for tests and the E2E harness. The prompt picks the script by name;
 * an unknown prompt plays `plain`. Each script is one turn; history only feeds the session memory. Every event is checked against the shared schema
 * before it is yielded, so a bad script surfaces as an INVALID_OUTPUT error.
 *
 * Warm notion (ADR 0001, P1.5-Q1): like the Claude adapter, which reports spawn and init only for
 * the turn that started its process, a thread's first turn here is cold and every later turn on
 * the same thread is warm: its `spawn` and `init` timing steps are skipped, so the orchestrator
 * records warm = 1. There is no idle close or cap; a thread stays warm for the engine's lifetime.
 *
 * Session memory (P3-Q1): like a real engine, each thread's session remembers the turns it saw:
 * the request's history when the session starts, then each prompt and reply. It starts over from
 * the history when the model, instructions or access change or the request is `fresh`; the `recall`
 * step says what it remembers, so a session that missed turns shows it.
 */
export class FakeEngine implements EngineAdapter {
  readonly id = 'fake';
  readonly #scripts: Readonly<Record<string, FakeScript>>;
  readonly #detect: EngineDetectResult;
  readonly #steerable: boolean;
  readonly #runs = new Map<string, RunState>();
  /** Threads with a turn running: like a warm engine, one turn per thread at a time (ADR 0001). */
  readonly #busyThreads = new LiveThreads();
  /** Threads that already started a turn: their "process" is warm, so spawn/init are not reported. */
  readonly #warmThreads = new Set<string>();
  /** What each thread's session remembers, and the model and instructions it started with. */
  readonly #sessions = new Map<string, { readonly fingerprint: string; readonly seen: readonly HistoryTurn[] }>();

  constructor(options: FakeEngineOptions = {}) {
    this.#scripts = options.scripts ?? FAKE_SCRIPTS;
    this.#detect = options.detect ?? { state: 'ready', version: 'fake-1' };
    this.#steerable = options.steerable === true;
  }

  detect(): Promise<EngineDetectResult> {
    return Promise.resolve({ ...this.#detect });
  }

  start(request: EngineRunRequest, signal: AbortSignal): AsyncIterable<EngineEvent> {
    return this.#run(request, signal);
  }

  send(runId: string, input: EngineInput): Promise<void> {
    const parsed = engineInputSchema.safeParse(input);
    if (!parsed.success) return Promise.reject(new EngineInputError('INVALID_INPUT', 'Invalid engine input'));
    const state = this.#runs.get(runId);
    if (!state) return Promise.reject(new EngineInputError('UNKNOWN_RUN', 'No live run with that id'));
    const msg = parsed.data;
    if (msg.type !== 'approval_decision') {
      if (!this.#steerable) return Promise.reject(new EngineInputError('UNSUPPORTED', 'FakeEngine accepts approval decisions only'));
      if (state.waiting) return Promise.reject(new EngineInputError('AWAITING_APPROVAL', 'The run waits on an approval'));
      state.notes.push(msg.text);
      return Promise.resolve();
    }
    const waiting = state.waiting;
    if (!waiting || waiting.approvalId !== msg.approvalId) {
      return Promise.reject(new EngineInputError('NOT_WAITING', 'The run is not waiting for that approval'));
    }
    state.waiting = null;
    waiting.resolve(msg.decision);
    return Promise.resolve();
  }

  async forgetThread(threadId: string): Promise<void> {
    await this.#busyThreads.ended(threadId);
    for (const id of threadsOf(threadId, this.#sessions.keys())) {
      this.#sessions.delete(id);
      this.#warmThreads.delete(id);
    }
  }

  async *#run(request: EngineRunRequest, signal: AbortSignal): AsyncGenerator<EngineEvent> {
    const { runId } = request;
    if (this.#runs.has(runId)) throw new EngineInputError('DUPLICATE_RUN', 'A run with that id is live');
    if (this.#busyThreads.has(request.threadId)) {
      throw new EngineInputError('BUSY', 'A turn is already running on that thread');
    }
    const state: RunState = { waiting: null, notes: [] };
    this.#runs.set(runId, state);
    this.#busyThreads.add(request.threadId);
    const warm = this.#warmThreads.has(request.threadId);
    this.#warmThreads.add(request.threadId);
    const fingerprint = JSON.stringify([request.model ?? null, request.instructions ?? null, request.access ?? null]);
    const kept = this.#sessions.get(request.threadId);
    const seen: readonly HistoryTurn[] =
      kept !== undefined && kept.fingerprint === fingerprint && request.fresh !== true ? kept.seen : [...(request.history ?? [])];
    let replied = '';
    /** Notes this turn read, in order: the session remembers them as the person's words. */
    const read: string[] = [];
    let seq = 0;

    /** Stamp and validate; a bad body becomes the run's INVALID_OUTPUT error. */
    const stamp = (body: EngineEventBody): EngineEvent => {
      const parsed = parseEngineEvent({ ...body, runId, seq });
      const event: EngineEvent = parsed.ok
        ? parsed.event
        : { type: 'error', code: 'INVALID_OUTPUT', message: 'Script event failed the schema', retryable: false, runId, seq };
      seq += 1;
      return event;
    };

    const awaitDecision = (approvalId: string): Promise<Decision> =>
      this.#awaitDecision(state, approvalId, signal);
    async function* play(script: FakeScript): AsyncGenerator<EngineEvent, Outcome> {
      for (const step of script) {
        if (signal.aborted) return 'cancelled';
        if (step.kind === 'delay') {
          await sleep(step.ms, signal);
          continue;
        }
        if (step.kind === 'tool_result') {
          request.onToolResult?.(step.toolCallId, step.status);
          continue;
        }
        if (step.kind === 'context') {
          request.onContext?.(step.reading);
          continue;
        }
        if (step.kind === 'output') {
          request.onToolOutput?.(step.toolCallId, step.chunk);
          continue;
        }
        if (step.kind === 'timing') {
          if (!warm) request.onTiming?.(step.mark);
          continue;
        }
        if (step.kind === 'boundary') {
          for (const note of state.notes.splice(0)) {
            read.push(note);
            const said = stamp({ type: 'text_delta', text: fakeSteerText(note) });
            if (said.type === 'text_delta') replied += said.text;
            yield said;
          }
          continue;
        }
        if (step.kind === 'recall') {
          const said = stamp({ type: 'text_delta', text: fakeRecallText(seen) });
          if (said.type === 'text_delta') replied += said.text;
          yield said;
          continue;
        }
        const event = stamp(step.kind === 'emit' ? step.event : step.request);
        if (event.type === 'text_delta') replied += event.text;
        // Register the wait before yielding, so a consumer can answer as soon as it sees the request.
        const pending =
          step.kind === 'approval' && !isTerminalEvent(event)
            ? awaitDecision(step.request.approvalId)
            : null;
        yield event;
        if (isTerminalEvent(event)) return 'terminal';
        if (step.kind === 'approval' && pending) {
          const decision = await pending;
          if (decision === 'aborted') return 'cancelled';
          const outcome = yield* play(decision === 'approve' ? step.approved : step.denied);
          if (outcome !== 'end') return outcome;
        }
      }
      return signal.aborted ? 'cancelled' : 'end';
    }

    try {
      if (signal.aborted) {
        yield stamp({ type: 'result', status: 'cancelled' });
        return;
      }
      const outcome = yield* play(this.#scripts[request.prompt] ?? this.#scripts['plain'] ?? []);
      if (outcome === 'cancelled') yield stamp({ type: 'result', status: 'cancelled' });
      else if (outcome === 'end') yield stamp({ type: 'result', status: 'completed' });
    } finally {
      state.waiting?.resolve('aborted');
      const after: HistoryTurn[] = [...seen, { role: 'user', text: request.prompt }, ...read.map((text) => ({ role: 'user' as const, text }))];
      if (replied !== '') after.push({ role: 'assistant', text: replied });
      this.#sessions.set(request.threadId, { fingerprint, seen: after });
      this.#runs.delete(runId);
      this.#busyThreads.delete(request.threadId);
    }
  }

  #awaitDecision(state: RunState, approvalId: string, signal: AbortSignal): Promise<Decision> {
    return new Promise((resolve) => {
      const onAbort = (): void => finish('aborted');
      function finish(d: Decision): void {
        signal.removeEventListener('abort', onAbort);
        state.waiting = null;
        resolve(d);
      }
      state.waiting = { approvalId, resolve: finish };
      signal.addEventListener('abort', onAbort, { once: true });
    });
  }
}
