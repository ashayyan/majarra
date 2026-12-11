import type { EngineDetectResult, EngineEvent, EngineInput } from '@majarra/shared';
import { EngineInputError, type EngineAdapter, type EngineRunRequest, type EngineWarmRequest } from './types.js';

/** An engine, or how to build it the first time a turn needs it (so an unused CLI is never started). */
export type EngineSource = EngineAdapter | (() => EngineAdapter);

export interface EngineRouterOptions {
  /** The engine a request without `engine` runs on (a plain thread, a bot left on Claude). */
  readonly defaultEngine: string;
  /** Every engine the app can run, by the id a bot stores (BOT_ENGINES). */
  readonly engines: Readonly<Record<string, EngineSource>>;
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

  constructor(options: EngineRouterOptions) {
    this.#sources = new Map(Object.entries(options.engines));
    if (!this.#sources.has(options.defaultEngine)) {
      throw new Error(`EngineRouter: no engine for the default "${options.defaultEngine}"`);
    }
    this.id = options.defaultEngine;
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
    const id = request.engine ?? this.id;
    let engine: EngineAdapter | undefined;
    try {
      engine = this.#engine(id);
    } catch (err) {
      yield fail(request.runId, 'ENGINE_CRASHED', `Engine ${id} could not start: ${String((err as Error)?.message ?? err)}`);
      return;
    }
    if (!engine) {
      yield fail(request.runId, 'UNKNOWN', `Engine ${id} is not available`);
      return;
    }
    if (this.#runs.has(request.runId)) {
      throw new EngineInputError('DUPLICATE_RUN', `Run ${request.runId} is already live`);
    }
    this.#runs.set(request.runId, engine);
    try {
      yield* engine.start(request, signal);
    } finally {
      this.#runs.delete(request.runId);
    }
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

  async closeAll(): Promise<void> {
    const results = await Promise.allSettled([...this.#built.values()].map((e) => e.closeAll?.()));
    const failed = results.find((r): r is PromiseRejectedResult => r.status === 'rejected');
    if (failed) throw failed.reason;
  }
}

function fail(runId: string, code: 'UNKNOWN' | 'ENGINE_CRASHED', message: string): EngineEvent {
  return { runId, seq: 0, type: 'error', code, message: message.slice(0, 500), retryable: false };
}
