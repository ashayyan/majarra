/**
 * P12-H4: bots in order. Each step works in its own chat, hands its answer to the next as a
 * quoted brief, and the last bot can send the work back. Through the real orchestrator and store.
 */
import type { DatabaseSync } from 'node:sqlite';
import { botTurn, type EngineEvent } from '@majarra/shared';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { FakeEngine, type FakeScript } from '../../src/engines/fake-engine.js';
import type { EngineAdapter, EngineRunRequest } from '../../src/engines/types.js';
import { Orchestrator } from '../../src/orchestrator/orchestrator.js';
import { BotStore, ThreadStore, openDatabase, runMigrations } from '../../src/store/index.js';
import { Handoff } from '../../src/team/handoff.js';
import { PIPELINE_SEND_BACKS, Pipeline, PipelineError, sentBack, stepTitle } from '../../src/team/pipeline.js';

const done = { kind: 'emit', event: { type: 'result', status: 'completed' } } as const;
const say = (t: string): FakeScript => [{ kind: 'delay', ms: 5 }, { kind: 'emit', event: { type: 'text_delta', text: t } }, done];
const fail: FakeScript = [{ kind: 'emit', event: { type: 'error', code: 'ENGINE_CRASHED', message: 'boom', retryable: false } }];

/** Picks a script by the first rule whose words are in the prompt. */
class Rules implements EngineAdapter {
  readonly id = 'fake';
  readonly prompts: string[] = [];
  rules: [string, () => FakeScript][] = [];
  readonly #inner = new FakeEngine({ scripts: {} });
  detect = () => this.#inner.detect();
  send = (...args: Parameters<EngineAdapter['send']>) => this.#inner.send(...args);
  async *start(request: EngineRunRequest, signal: AbortSignal): AsyncIterable<EngineEvent> {
    this.prompts.push(request.prompt);
    const hit = this.rules.find(([words]) => request.prompt.includes(words));
    const script = hit ? hit[1]() : say('ok');
    yield* new FakeEngine({ scripts: { [request.prompt]: script } }).start(request, signal);
  }
}

let db: DatabaseSync;
let threads: ThreadStore;
let bots: BotStore;
let engine: Rules;
let pipeline: Pipeline;
let ids: string[];

beforeEach(() => {
  db = openDatabase(':memory:');
  runMigrations(db);
  threads = new ThreadStore(db);
  bots = new BotStore(db);
  engine = new Rules();
  const orchestrator = new Orchestrator({ db, threads, engine, onEvent: () => undefined, threadConfigFor: (id) => bots.threadConfig(id) });
  pipeline = new Pipeline({ db, threads, bots, orchestrator });
  ids = ['Puller', 'Drafter', 'Reviewer'].map((name) => bots.create({ name, avatar: 'sky' }).id);
  // Handoff is only here to show a step's chat cannot hand on.
  handoff = new Handoff({ db, threads, bots, orchestrator });
});
afterEach(() => db.close());
let handoff: Handoff;

const userTexts = (threadId: string) =>
  (db.prepare("SELECT text FROM message WHERE thread_id = ? AND role = 'user' ORDER BY created_at, rowid").all(threadId) as { text: string }[]).map((r) => r.text);

describe('Pipeline', () => {
  it('runs 3 steps in order, each in its own chat, handing each answer on as a quoted brief', async () => {
    engine.rules = [
      ['step 1 of 3', () => say('three facts')],
      ['step 2 of 3', () => say('a draft from the facts')],
      ['step 3 of 3', () => say('final: looks good')],
    ];
    const started = pipeline.start({ title: 'Weekly post', goal: 'Write the weekly post.', botIds: ids });
    expect(started.threadIds).toHaveLength(3);
    const titles = threads.list().filter((t) => started.threadIds.includes(t.id)).map((t) => t.title).sort();
    expect(titles).toEqual(['Weekly post (1/3: Puller)', 'Weekly post (2/3: Drafter)', 'Weekly post (3/3: Reviewer)']);
    const result = await started.done;
    expect(result.status).toBe('done');
    expect(result.steps.map((s) => [s.status, s.runs])).toEqual([['done', 1], ['done', 1], ['done', 1]]);
    const [a, b, c] = started.threadIds as [string, string, string];
    expect(userTexts(a)[0]).toContain('Write the weekly post.');
    expect(userTexts(b)[0]).toContain('> three facts');
    expect(userTexts(c)[0]).toContain('> a draft from the facts');
    expect(userTexts(c)[0]).toContain('SEND BACK:');
    // The steps after the first read another bot's words, so their chats are untrusted.
    const untrusted = (id: string) => (db.prepare('SELECT untrusted_at FROM thread WHERE id = ?').get(id) as { untrusted_at: string | null }).untrusted_at;
    expect(untrusted(a)).toBeNull();
    expect(untrusted(b)).not.toBeNull();
    // The chats are linked, and a step's chat cannot hand its work to a bot outside.
    expect(db.prepare('SELECT COUNT(*) AS n FROM bot_handoff').get()).toEqual({ n: 2 });
    expect(handoff.check(b)).toBe('CHAINED');
  });

  it('lets the reviewer send the work back, then reviews the new version', async () => {
    let reviews = 0;
    engine.rules = [
      ['sent your work', () => say('a better draft')],
      ['step 1 of 3', () => say('facts')],
      ['step 2 of 3', () => say('a weak draft')],
      ['step 3 of 3', () => (++reviews === 1 ? say('SEND BACK: the opening is too long') : say('final: good now'))],
    ];
    const started = pipeline.start({ title: 'Post', goal: 'Write it.', botIds: ids });
    const result = await started.done;
    expect(result.status).toBe('done');
    expect(result.sentBack).toBe(1);
    expect(result.steps.map((s) => s.runs)).toEqual([1, 2, 2]);
    // Nothing in the chats of the steps passes for the person's words.
    for (const text of started.threadIds.flatMap(userTexts)) expect(botTurn(text), text).toMatchObject({ kind: 'job', team: 'Post' });
    const [, b, c] = started.threadIds as [string, string, string];
    expect(userTexts(b)[1]).toContain('> the opening is too long');
    expect(userTexts(c)[1]).toContain('> a better draft');
  });

  it(`stops after ${String(PIPELINE_SEND_BACKS)} send-backs`, async () => {
    engine.rules = [['step 3 of 3', () => say('send back: still wrong')]];
    const result = await pipeline.start({ title: 'Post', goal: 'Write it.', botIds: ids }).done;
    expect(result.status).toBe('sent_back_limit');
    expect(result.sentBack).toBe(PIPELINE_SEND_BACKS);
    expect(result.steps.map((s) => s.runs)).toEqual([1, 1 + PIPELINE_SEND_BACKS, 1 + PIPELINE_SEND_BACKS]);
  });

  it('stops at a failing step and leaves the rest not started', async () => {
    engine.rules = [['step 2 of 3', () => fail]];
    const result = await pipeline.start({ title: 'Post', goal: 'Write it.', botIds: ids }).done;
    expect(result.status).toBe('error');
    expect(result.steps.map((s) => s.status)).toEqual(['done', 'error', 'not_started']);
  });

  it('stops when cancelled', async () => {
    const slow: FakeScript = [...Array.from({ length: 100 }, () => ({ kind: 'delay', ms: 10 }) as const), done];
    engine.rules = [['step 1 of 3', () => slow]];
    const controller = new AbortController();
    const started = pipeline.start({ title: 'Post', goal: 'Write it.', botIds: ids, signal: controller.signal });
    setTimeout(() => controller.abort(), 30);
    const result = await started.done;
    expect(result.status).toBe('cancelled');
    expect(result.steps.map((s) => s.status)).toEqual(['cancelled', 'not_started', 'not_started']);
  });

  it('checks what it starts with', () => {
    const code = (fn: () => unknown) => {
      try {
        fn();
      } catch (error) {
        return error instanceof PipelineError ? error.code : 'other';
      }
      return undefined;
    };
    expect(code(() => pipeline.start({ title: '', goal: 'g', botIds: ids }))).toBe('BAD_TITLE');
    expect(code(() => pipeline.start({ title: 'a\nb', goal: 'g', botIds: ids }))).toBe('BAD_TITLE');
    expect(code(() => pipeline.start({ title: 't', goal: ' ', botIds: ids }))).toBe('BAD_GOAL');
    expect(code(() => pipeline.start({ title: 't', goal: 'g', botIds: [ids[0] ?? ''] }))).toBe('BAD_STEPS');
    expect(code(() => pipeline.start({ title: 't', goal: 'g', botIds: [...ids, ...ids] }))).toBe('BAD_STEPS');
    expect(code(() => pipeline.start({ title: 't', goal: 'g', botIds: [ids[0] ?? '', 'missing'] }))).toBe('NO_BOT');
    expect(threads.list()).toEqual([]);
  });

  it('reads a send-back and names a step', () => {
    expect(sentBack('  SEND BACK: fix the title')).toBe('fix the title');
    expect(sentBack('send back:')).toBe('The reviewer sent it back without notes.');
    expect(sentBack('Looks good. SEND BACK: no')).toBeNull();
    expect(stepTitle('Post', 1, 3, 'Drafter')).toBe('Post (2/3: Drafter)');
    expect(stepTitle('x'.repeat(250), 0, 2, 'A').length).toBe(200);
  });
});
