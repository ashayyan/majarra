import { randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { parseEngineEvent, type ChatEssentialsResponses, type EngineEvent, type SideEventPayload } from '@majarra/shared';
import type { EngineAdapter } from '../engines/types.js';
import { BotBudgetReachedError } from '../ledger/bot-budget.js';
import { SpendingCapReachedError } from '../ledger/spending-caps.js';
import { ThreadNotFoundError } from '../store/threads.js';
import { ThreadBusyError, withUntrustedContext, type Orchestrator, type SideRunConfig } from './orchestrator.js';

/** Most side questions being answered at once, in every chat together. */
const SIDE_ANSWERS_MAX = 2;
/** Most characters of a side question's earlier turns that go with the next one, newest first. */
const EARLIER_MAX_CHARS = 24_000;

export const SIDE_INSTRUCTIONS =
  'The person asks a quick question beside a chat that goes on without you. The chat is quoted under the question. ' +
  'Answer the question from what the chat holds and what you know, briefly, in the language of the question. ' +
  'You have no tools here and nothing you write changes the chat: if the answer needs work, say what the person can ask for in the chat.';

export interface SideQuestionsOptions {
  readonly db: DatabaseSync;
  readonly engine: EngineAdapter;
  /** Orchestrator.sideConfig: the chat's own engine and model, a refusal, or the error of a cap that is reached. */
  readonly configFor: Orchestrator['sideConfig'];
  /** ContextBudgeter.seedFor: what the chat holds now. */
  readonly seedFor: (threadId: string) => string;
  /** Errors are swallowed. */
  readonly onEvent: (event: SideEventPayload) => void;
  /** An answer's usage row was written: the ledger rolls today up. Errors are swallowed. */
  readonly onUsage?: () => void;
  readonly now?: () => Date;
  readonly newId?: () => string;
}

interface Side {
  readonly id: string;
  readonly threadId: string;
  readonly turns: { readonly question: string; answer: string }[];
  seq: number;
  live: { readonly engineThreadId: string; readonly controller: AbortController; readonly done: Promise<void> } | null;
}

type Ending = { readonly type: 'done' } | { readonly type: 'error'; readonly code: string };

/**
 * Quick questions beside a chat. Each one is an engine run of its own on a session that is forgotten
 * after it, with nothing it may touch (`access: 'none'`). It reads the chat as quoted data and writes
 * no message and no run: the chat's own work goes on as if nobody had asked. A question and its
 * answers live here until the person closes them or the app ends.
 */
export class SideQuestions {
  readonly #o: SideQuestionsOptions;
  readonly #now: () => Date;
  readonly #newId: () => string;
  readonly #sides = new Map<string, Side>();
  /** Answers being written, also of a question closed meanwhile, by engine session. */
  readonly #running = new Map<string, Promise<void>>();

  constructor(options: SideQuestionsOptions) {
    this.#o = options;
    this.#now = options.now ?? (() => new Date());
    this.#newId = options.newId ?? (() => randomUUID());
  }

  /**
   * Asks beside the chat, or once more under `sideId`. The answer comes as events. Throws
   * ThreadNotFoundError for an unknown chat or question, ThreadBusyError while this question's last
   * answer is still being written.
   */
  ask({ threadId, sideId, text }: { threadId: string; sideId: string | null; text: string }): ChatEssentialsResponses['side.ask'] {
    const known = sideId === null ? undefined : this.#sides.get(sideId);
    if (sideId !== null && known?.threadId !== threadId) throw new ThreadNotFoundError();
    if (known?.live) throw new ThreadBusyError();
    let config: ReturnType<Orchestrator['sideConfig']>;
    try {
      config = this.#o.configFor(threadId);
    } catch (error) {
      if (error instanceof SpendingCapReachedError || error instanceof BotBudgetReachedError) return { refused: 'CAP' };
      throw error;
    }
    if (typeof config === 'string') return { refused: config };
    if (this.#running.size >= SIDE_ANSWERS_MAX) return { refused: 'TWO_OPEN' };
    const side: Side = known ?? { id: this.#newId(), threadId, turns: [], seq: 0, live: null };
    const prompt = withUntrustedContext(text, { source: 'the chat this question is about', text: [this.#o.seedFor(threadId), earlier(side)].filter((t) => t !== '').join('\n') });
    this.#sides.set(side.id, side);
    side.turns.push({ question: text, answer: '' });
    const controller = new AbortController();
    const engineThreadId = this.#newId();
    const done = this.#answer(side, config, prompt, engineThreadId, controller).finally(() => this.#running.delete(engineThreadId));
    this.#running.set(engineThreadId, done);
    side.live = { engineThreadId, controller, done };
    return { sideId: side.id };
  }

  /** Ends the answer being written; what came stays. */
  stop(sideId: string): void {
    this.#sides.get(sideId)?.live?.controller.abort();
  }

  /** Ends the answer being written and forgets the question. No event of it comes after this. */
  close(sideId: string): void {
    this.stop(sideId);
    this.#sides.delete(sideId);
  }

  /** The chat is being deleted. */
  closeFor(threadId: string): void {
    for (const side of [...this.#sides.values()]) if (side.threadId === threadId) this.close(side.id);
  }

  /** Kill switch: every answer ends. Resolves once their engine runs did. */
  async stopAll(): Promise<void> {
    for (const id of this.#sides.keys()) this.stop(id);
    await Promise.all(this.#running.values());
  }

  /** What an engine session may touch while it answers: 'none'; undefined for any other session. */
  accessOf(engineThreadId: string): 'none' | undefined {
    return this.#running.has(engineThreadId) ? 'none' : undefined;
  }

  async #answer(side: Side, config: SideRunConfig, prompt: string, engineThreadId: string, controller: AbortController): Promise<void> {
    // The caller gets the question's id before its first event.
    await Promise.resolve();
    let ending: Ending;
    try {
      ending = await this.#run(side, config, prompt, engineThreadId, controller.signal);
    } catch {
      ending = { type: 'error', code: 'ENGINE_CRASHED' };
    }
    if (controller.signal.aborted) ending = { type: 'done' };
    await this.#o.engine.forgetThread?.(engineThreadId).catch(() => undefined);
    side.live = null;
    this.#emit(side, ending);
  }

  async #run(side: Side, config: SideRunConfig, prompt: string, engineThreadId: string, signal: AbortSignal): Promise<Ending> {
    const runId = this.#newId();
    const { engine, model, effort } = config;
    const turn = side.turns.at(-1);
    let seq = 0;
    /** Ends an engine that does what a question gives it no right to, before it goes on. */
    const cutOff = new AbortController();
    const invalid = (): Ending => {
      cutOff.abort();
      return { type: 'error', code: 'INVALID_OUTPUT' };
    };
    const events = this.#o.engine.start(
      {
        runId,
        threadId: engineThreadId,
        prompt,
        history: [],
        instructions: SIDE_INSTRUCTIONS,
        access: 'none',
        ...(engine !== undefined && { engine }),
        ...(model !== undefined && { model }),
        ...(effort !== undefined && { effort }),
      },
      AbortSignal.any([signal, cutOff.signal]),
    );
    for await (const raw of events) {
      const parsed = parseEngineEvent(raw);
      if (!parsed.ok || parsed.event.runId !== runId || parsed.event.seq !== seq) return invalid();
      seq += 1;
      const { event } = parsed;
      if (event.type === 'text_delta') {
        if (turn) turn.answer += event.text;
        this.#emit(side, { type: 'delta', text: event.text });
      } else if (event.type === 'usage') this.#recordUsage(config, event);
      else if (event.type === 'result') return { type: 'done' };
      else if (event.type === 'error') return { type: 'error', code: event.code };
      // A question has nothing to act with; an engine that asks to is not answering it.
      else return invalid();
    }
    return { type: 'error', code: 'ENGINE_CRASHED' };
  }

  #emit(side: Side, event: Ending | { readonly type: 'delta'; readonly text: string }): void {
    if (this.#sides.get(side.id) !== side) return;
    const { id: sideId, threadId } = side;
    const seq = side.seq;
    side.seq += 1;
    try {
      this.#o.onEvent({ sideId, threadId, seq, ...event });
    } catch {
      // A closed window must not break the answer.
    }
  }

  #recordUsage(config: SideRunConfig, event: Extract<EngineEvent, { type: 'usage' }>): void {
    this.#o.db
      .prepare(
        `INSERT INTO usage_event (id, run_id, bot_id, engine, model, source, input_tokens, output_tokens,
           cache_read_tokens, cache_write_tokens, cost_usd, created_at, purpose, cost_estimated, plan_unit, plan_units)
         VALUES (?, NULL, ?, ?, ?, 'result', ?, ?, ?, ?, ?, ?, 'foreground', ?, ?, ?)`,
      )
      .run(
        this.#newId(),
        config.botId,
        config.engineId,
        config.model ?? event.model ?? null,
        event.inputTokens,
        event.outputTokens,
        event.cacheReadTokens ?? 0,
        event.cacheWriteTokens ?? 0,
        event.costUsd ?? null,
        this.#now().toISOString(),
        event.costUsd !== undefined && event.costEstimated === true ? 1 : 0,
        event.planUnits?.unit ?? null,
        event.planUnits?.amount ?? null,
      );
    try {
      this.#o.onUsage?.();
    } catch {
      // The ledger's rollup must not break the answer.
    }
  }
}

/** The question's own earlier turns, oldest first, one JSON object per line like the chat's messages. */
function earlier(side: Side): string {
  const lines: string[] = [];
  let room = EARLIER_MAX_CHARS;
  for (const { question, answer } of [...side.turns].reverse()) {
    const line = JSON.stringify({ asked_beside_the_chat: question, answered: answer });
    room -= line.length;
    if (room < 0) break;
    lines.unshift(line);
  }
  return lines.join('\n');
}
