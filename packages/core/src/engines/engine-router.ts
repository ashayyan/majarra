import type { EngineDetectResult, EngineErrorCode, EngineEvent, EngineInput } from '@majarra/shared';
import { holdsAccess } from './engine-policy.js';
import { EngineInputError, type EngineAdapter, type EngineRunRequest, type EngineWarmRequest } from './types.js';

/** An engine, or how to build it the first time a turn needs it (so an unused CLI is never started). */
export type EngineSource = EngineAdapter | (() => EngineAdapter);

export interface EngineRouterOptions {
  /** The engine a request without `engine` runs on (a plain thread, a bot left on Claude). */
  readonly defaultEngine: string;
  /** Every engine the app can run, by the id a bot stores (BOT_ENGINES). */
  readonly engines: Readonly<Record<string, EngineSource>>;
  /** P3-B7: a backup took a turn over, and why (an error code; never the message). */
  readonly onFallback?: (switched: { readonly from: string; readonly to: string; readonly code: EngineErrorCode }) => void;
  /**
   * Accounts (owner, 2026-12-17): the engine for a second plan of the same CLI, started with its
   * own config folder (`profileDir`, made by Majarra). Built on the first turn that needs it, kept
   * per engine and folder; undefined when that engine has no profiles.
   */
  readonly profileEngine?: (engine: string, profileDir: string) => EngineAdapter | undefined;
}

/**
 * One adapter in front of several (P3, D26): each turn runs on the engine its bot names, so the
 * orchestrator keeps one engine and one set of rules. The router adds no events of its own except
 * the single terminal error for an engine it cannot run, and it keeps every rule of the stream it
 * passes on. Input goes to the engine that started the run; the kill switch reaches every engine
 * that was built.
 */
export class EngineRouter implements EngineAdapter {
  readonly id: string;
  readonly #sources: ReadonlyMap<string, EngineSource>;
  readonly #built = new Map<string, EngineAdapter>();
  /** Live runs, so send() reaches the engine that started each. */
  readonly #runs = new Map<string, EngineAdapter>();
  readonly #onFallback: EngineRouterOptions['onFallback'];
  readonly #profileEngine: EngineRouterOptions['profileEngine'];
  /** Profile engines built so far, by engine and folder. */
  readonly #profiles = new Map<string, EngineAdapter>();

  constructor(options: EngineRouterOptions) {
    this.#sources = new Map(Object.entries(options.engines));
    if (!this.#sources.has(options.defaultEngine)) {
      throw new Error(`EngineRouter: no engine for the default "${options.defaultEngine}"`);
    }
    this.id = options.defaultEngine;
    this.#onFallback = options.onFallback;
    this.#profileEngine = options.profileEngine;
    // An engine given ready-made may already hold processes, so the kill switch must reach it.
    for (const [id, source] of this.#sources) if (typeof source !== 'function') this.#built.set(id, source);
  }

  /** Engine ids in the order they were given. */
  engineIds(): string[] {
    return [...this.#sources.keys()];
  }

  /** The engine for an id, built on first use; undefined for an unknown id. Throws when building fails. */
  #engine(id: string): EngineAdapter | undefined {
    const built = this.#built.get(id);
    if (built) return built;
    const source = this.#sources.get(id);
    if (source === undefined) return undefined;
    const engine = typeof source === 'function' ? source() : source;
    this.#built.set(id, engine);
    return engine;
  }

  /** A profile's engine (its own config folder), built on first use; undefined when it has none. */
  #profile(id: string, dir: string): EngineAdapter | undefined {
    const key = `${id}\u0000${dir}`;
    const built = this.#profiles.get(key);
    if (built) return built;
    const engine = this.#profileEngine?.(id, dir);
    if (engine) this.#profiles.set(key, engine);
    return engine;
  }

  engineIdFor(engine: string | undefined): string {
    return engine ?? this.id;
  }

  async detect(): Promise<EngineDetectResult> {
    const engine = this.#engine(this.id);
    // The constructor made sure the default exists.
    if (!engine) throw new Error(`EngineRouter: no engine ${this.id}`);
    return engine.detect();
  }

  /** Detect one engine (the engine picker shows which are installed); undefined for an unknown id. */
  async detectEngine(id: string): Promise<EngineDetectResult | undefined> {
    return this.#engine(id)?.detect();
  }

  async *start(request: EngineRunRequest, signal: AbortSignal): AsyncGenerator<EngineEvent> {
    // P3-B7: the bot's engine first, then each backup in order.
    const chain: { engine: string; model?: string }[] = [
      { engine: request.engine ?? this.id, ...(request.model !== undefined && { model: request.model }) },
      // A plan or a side question is never given to a backup that could act on its own.
      ...(request.fallbacks ?? []).filter((f) => request.access === undefined || holdsAccess(f.engine)),
    ];
    const first = chain[0]?.engine ?? this.id;
    if (request.access !== undefined && !holdsAccess(first)) {
      yield fail(request.runId, 0, 'UNKNOWN', `Engine ${first} cannot be kept from acting on its own`);
      return;
    }
    /** Events passed on so far: a backup's events are numbered after them. */
    let passed = 0;
    const after = (at: number): number => chain.findIndex((f, i) => i > at && request.mayTakeOver?.(f) !== false);
    for (let i = 0, next = 0; ; i = next) {
      const step = chain[i];
      if (step === undefined) return;
      const id = step.engine;
      const turn = withFreshness(i === 0 ? request : backupRequest(request, step), id);
      let engine: EngineAdapter | undefined;
      let failure: { code: EngineErrorCode; message: string } | undefined;
      try {
        // The account's own profile runs the turn's first engine; backups run on their own sign-in.
        const dir = i === 0 ? request.account?.profileDir : undefined;
        engine = dir !== undefined ? this.#profile(id, dir) : this.#engine(id);
        if (!engine) failure = { code: 'UNKNOWN', message: `Engine ${id} is not available` };
      } catch (err) {
        failure = { code: 'ENGINE_CRASHED', message: `Engine ${id} could not start: ${String((err as Error)?.message ?? err)}` };
      }
      if (failure !== undefined || engine === undefined) {
        next = after(i);
        if (next > 0 && !signal.aborted) {
          this.#switchTo(request, chain[next], id, failure?.code ?? 'UNKNOWN');
          continue;
        }
        yield fail(request.runId, passed, failure?.code === 'ENGINE_CRASHED' ? 'ENGINE_CRASHED' : 'UNKNOWN', failure?.message ?? `Engine ${id} is not available`);
        return;
      }
      if (this.#runs.has(request.runId)) {
        throw new EngineInputError('DUPLICATE_RUN', `Run ${request.runId} is already live`);
      }
      this.#runs.set(request.runId, engine);
      /** Whether this engine has shown anything of an answer: after that the turn is its own. */
      let answered = false;
      let fellBack = false;
      /** This engine numbers from 0; its events go out after those already passed on. */
      const offset = passed;
      try {
        for await (const event of engine.start(turn, signal)) {
          if (event.type === 'error' && !answered && FALLBACK_CODES.has(event.code) && !signal.aborted && (next = after(i)) > 0) {
            this.#switchTo(request, chain[next], id, event.code);
            fellBack = true;
            break;
          }
          if (ANSWER_EVENTS.has(event.type)) answered = true;
          yield offset === 0 ? event : { ...event, seq: event.seq + offset };
          passed += 1;
        }
      } finally {
        this.#runs.delete(request.runId);
      }
      if (!fellBack) return;
    }
  }

  /** Tell the caller and the log that a backup takes the turn over. */
  #switchTo(request: EngineRunRequest, next: { engine: string; model?: string } | undefined, from: string, code: EngineErrorCode): void {
    if (next === undefined) return;
    this.#onFallback?.({ from, to: next.engine, code });
    request.onEngineSwitch?.(next.engine, next.model, code);
  }

  send(runId: string, input: EngineInput): Promise<void> {
    const engine = this.#runs.get(runId);
    if (!engine) return Promise.reject(new EngineInputError('UNKNOWN_RUN', `No live run ${runId}`));
    return engine.send(runId, input);
  }

  async prewarm(request: EngineWarmRequest): Promise<boolean> {
    try {
      const engine = this.#engine(request.engine ?? this.id);
      return engine?.prewarm ? await engine.prewarm(request) : false;
    } catch {
      return false;
    }
  }

  /** An engine not built yet keeps nothing in memory, and its saved id goes with the chat's row. */
  async forgetThread(threadId: string): Promise<void> {
    await Promise.allSettled(this.#all().map((e) => e.forgetThread?.(threadId)));
  }

  #all(): EngineAdapter[] {
    return [...this.#built.values(), ...this.#profiles.values()];
  }

  async closeAll(): Promise<void> {
    const results = await Promise.allSettled(this.#all().map((e) => e.closeAll?.()));
    const failed = results.find((r): r is PromiseRejectedResult => r.status === 'rejected');
    if (failed) throw failed.reason;
  }
}

function fail(runId: string, seq: number, code: 'UNKNOWN' | 'ENGINE_CRASHED', message: string): EngineEvent {
  return { runId, seq, type: 'error', code, message: message.slice(0, 500), retryable: false };
}

/**
 * P3-B7: failures a backup may answer for: the engine could not be reached, refused the sign-in or
 * key, was rate limited, or crashed. Anything else (an invalid request, a cut-off reply) would
 * fail the same way on a backup, or is the person's to see.
 */
export const FALLBACK_CODES: ReadonlySet<EngineErrorCode> = new Set(['AUTH_REQUIRED', 'RATE_LIMITED', 'NETWORK', 'ENGINE_CRASHED']);
/** Events that show an answer: once one is out, a failure is the turn's, never a backup's. */
const ANSWER_EVENTS: ReadonlySet<EngineEvent['type']> = new Set(['text_delta', 'tool_call', 'approval_request', 'result']);

/**
 * P3-Q1: a turn on an engine other than the one that ran the thread's last turn is `fresh`: that
 * engine may hold a session from before the switch that never saw the other engine's turns.
 */
function withFreshness(turn: EngineRunRequest, engine: string): EngineRunRequest {
  if (turn.lastEngine === undefined || turn.lastEngine === engine || turn.fresh === true) return turn;
  return { ...turn, fresh: true };
}

/** A backup's turn: its own engine and model, and no backups or switch hook of its own. */
function backupRequest(request: EngineRunRequest, step: { engine: string; model?: string }): EngineRunRequest {
  const turn: { -readonly [K in keyof EngineRunRequest]: EngineRunRequest[K] } = { ...request, engine: step.engine };
  delete turn.fallbacks;
  delete turn.onEngineSwitch;
  delete turn.mayTakeOver;
  delete turn.model;
  // Model teams: effort is the role's pick for its own engine; a backup runs at its default.
  delete turn.effort;
  if (step.model !== undefined) turn.model = step.model;
  return turn;
}
