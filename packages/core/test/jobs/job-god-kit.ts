/** A goal in God mode with a real database, orchestrator, judge and report. The bot is played by a function. */
import { randomUUID } from 'node:crypto';
import { existsSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import type { EngineErrorCode, EngineEvent, EngineEventBody, EngineInput, RunEventPayload } from '@majarra/shared';
import type { EngineAdapter, EngineRunRequest } from '../../src/engines/types.js';
import { EvidenceChecker, type EvidenceCheckerOptions } from '../../src/jobs/evidence.js';
import { JobRunner, type JobRunnerOptions } from '../../src/jobs/job-runner.js';
import type { Job, JobItem } from '../../src/jobs/job-store.js';
import { Orchestrator } from '../../src/orchestrator/orchestrator.js';
import type { GodModeEnableInput } from '../../src/policy/god-mode.js';
import { ChatFamily } from '../../src/team/family.js';
import { GodKit } from '../policy/god-kit.js';

export interface Turn {
  readonly prompt: string;
  /** The step's position; null while planning. */
  readonly step: number | null;
  readonly threadId: string;
  readonly runId: string;
  /** Asks to use a tool, as an engine does; false when it may not. */
  ask(tool: string, input: unknown): Promise<boolean>;
}
export type Play = (turn: Turn) => string | { readonly limit: true } | Promise<string | { readonly limit: true }>;

export const fence = (kind: string, body: unknown): string => `\n\`\`\`majarra-${kind}\n${JSON.stringify(body)}\n\`\`\``;
export const DONE = fence('done', {});
const stepOf = (prompt: string): number | null => {
  const m = /^Step (\d+) of/m.exec(prompt);
  return m ? Number(m[1]) - 1 : null;
};

class Player implements EngineAdapter {
  readonly id = 'claude';
  readonly prompts: string[] = [];
  readonly #answers = new Map<string, (yes: boolean) => void>();
  constructor(readonly play: Play) {}
  detect = () => Promise.resolve({ state: 'ready' as const });
  send = (_runId: string, input: EngineInput): Promise<void> => {
    if (input.type === 'approval_decision') this.#answers.get(input.approvalId)?.(input.decision === 'approve');
    return Promise.resolve();
  };
  async *start(request: EngineRunRequest): AsyncIterable<EngineEvent> {
    this.prompts.push(request.prompt);
    const { runId } = request;
    let seq = 0;
    const waiting: EngineEventBody[] = [];
    let wake: () => void = () => undefined;
    const push = (body: EngineEventBody): void => {
      waiting.push(body);
      wake();
    };
    const ask = (tool: string, input: unknown): Promise<boolean> => {
      const id = randomUUID();
      push({ type: 'tool_call', toolCallId: id, name: tool, input } as EngineEventBody);
      return new Promise((resolve) => {
        this.#answers.set(id, resolve);
        push({ type: 'approval_request', approvalId: id, toolCallId: id, tool, summary: tool, risk: 'high' } as EngineEventBody);
      });
    };
    // A turn of the kit, too, takes a moment before the bot does anything.
    void Promise.resolve().then(() => this.play({ prompt: request.prompt, step: stepOf(request.prompt), threadId: request.threadId, runId, ask })).then((said) => {
      if (typeof said !== 'string') return push({ type: 'error', code: 'RATE_LIMITED' satisfies EngineErrorCode, message: 'The plan is used up', retryable: true });
      push({ type: 'text_delta', text: said });
      push({ type: 'result', status: 'completed' });
    });
    for (;;) {
      if (waiting.length === 0) await new Promise<void>((resolve) => (wake = resolve));
      for (const body of waiting.splice(0)) {
        yield { runId, seq: seq++, ...body } as EngineEvent;
        if (body.type === 'result' || body.type === 'error') return;
      }
    }
  }
}

const ITEM = "SELECT g.job_id, g.position FROM run r JOIN goal_run g ON g.run_id = r.id WHERE r.thread_id = ? AND r.status = 'running' ORDER BY r.rowid DESC LIMIT 1";

export class JobKit {
  readonly god: GodKit;
  readonly work = mkdtempSync(path.join(tmpdir(), 'majarra-god-job-'));
  readonly pushed: RunEventPayload[] = [];
  readonly slept: number[] = [];
  readonly changes: Job[] = [];
  readonly chat: string;
  readonly player: Player;
  readonly orchestrator: Orchestrator;
  runner: JobRunner;
  /** What a pause does; by default it is over at once. */
  sleep: (ms: number) => Promise<void> = () => Promise.resolve();

  constructor(play: Play, readonly options: Partial<JobRunnerOptions> = {}, readonly evidence: Partial<EvidenceCheckerOptions> = {}, from?: { readonly db: DatabaseSync; readonly chat: string }) {
    this.god = new GodKit({}, from?.db);
    Object.defineProperty(this.god, 'now', { get: () => Date.now() });
    const { db } = this.god;
    const family = new ChatFamily(db);
    this.god.start({
      itemOf: (threadId) => {
        for (const id of [threadId, ...family.parentsOf(threadId)]) {
          const row = db.prepare(ITEM).get(id) as { job_id: string; position: number | null } | undefined;
          if (row !== undefined) return { jobId: row.job_id, position: row.position };
        }
        return null;
      },
    });
    this.chat = from?.chat ?? this.god.chat('Launch');
    this.player = new Player(play);
    this.orchestrator = new Orchestrator({ db, threads: this.god.threads, engine: this.player, onEvent: (p) => this.pushed.push(p), godMode: this.god.god });
    this.runner = this.start();
  }

  /** The runner of a freshly started app over the same database. */
  start(): JobRunner {
    this.runner = new JobRunner({
      db: this.god.db,
      orchestrator: this.orchestrator,
      checker: new EvidenceChecker({ workspaceDirs: [this.work], fetch: () => Promise.resolve({ status: 200 }), ...this.evidence }),
      busyWaitMs: 1,
      waitPollMs: 1,
      sleep: (ms) => {
        this.slept.push(ms);
        return this.sleep(ms);
      },
      godMode: this.god.god,
      godReport: this.god.store,
      onChange: (job) => this.changes.push(job),
      ...this.options,
    });
    return this.runner;
  }

  /** Turns God mode on for the chat and works the goal as far as it goes. */
  async carry(goal: string, over: { readonly on?: Partial<GodModeEnableInput>; readonly job?: { persist?: boolean; tries?: number | 'no_limit'; budgetUsd?: number } } = {}): Promise<{ readonly id: string; readonly session: string }> {
    const session = this.god.on(this.chat, over.on);
    const { id } = this.runner.start({ threadId: this.chat, goal, ...over.job });
    await this.runner.idle();
    return { id, session };
  }

  job(id: string): Job {
    const job = this.runner.store.get(id);
    if (job === null) throw new Error('no such job');
    return job;
  }
  step(id: string, position: number): JobItem {
    const item = this.job(id).items[position];
    if (item === undefined) throw new Error('no such step');
    return item;
  }
  /** Turns the bot had on a step. */
  turns(position: number): string[] {
    return this.player.prompts.filter((p) => stepOf(p) === position);
  }
  get cards(): number {
    return this.pushed.filter((p) => p.event.type === 'approval_request').length;
  }
  write(name: string, text = 'made'): void {
    writeFileSync(path.join(this.work, name), text);
  }
  has(name: string): boolean {
    return existsSync(path.join(this.work, name));
  }
}
