/**
 * Work with nobody at the computer: a routine's, and God mode's after its attended time. Only an
 * engine whose terms allow that may do it, and it carries over to everything the work asks for.
 */
import type { DatabaseSync } from 'node:sqlite';
import type { EngineErrorCode, EngineEvent } from '@majarra/shared';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { EngineRouter } from '../../src/engines/engine-router.js';
import type { EngineAdapter, EngineRunRequest } from '../../src/engines/types.js';
import { EngineNeedsYouError, Orchestrator, type OrchestratorOptions } from '../../src/orchestrator/orchestrator.js';
import type { BotStore, ThreadStore } from '../../src/store/index.js';
import { QueuedMessages, RoomStore } from '../../src/store/index.js';
import { Delegator } from '../../src/team/delegate.js';
import { Handoff } from '../../src/team/handoff.js';
import { DONE, JobKit, fence } from '../jobs/job-god-kit.js';
import { GodKit, MINUTE, START } from '../policy/god-kit.js';

/** One message as it reached an engine. */
interface Ran {
  readonly engine: string;
  readonly prompt: string;
  readonly unattended: boolean;
}

const HOUR = 60 * MINUTE;
let kit: GodKit;
let db: DatabaseSync;
let threads: ThreadStore;
let bots: BotStore;
let orchestrator: Orchestrator;
let delegator: Delegator;
let handoff: Handoff;
let ran: Ran[];
/** What the bot does in a turn, by how its message begins. */
let acts: Record<string, (threadId: string, signal: AbortSignal) => Promise<unknown>>;
/** Engines that fail before they answer. */
let failing: Record<string, EngineErrorCode>;
let closing: () => Promise<void>;

class Engine implements EngineAdapter {
  constructor(readonly id: string) {}
  detect = () => Promise.resolve({ state: 'ready' as const });
  send = () => Promise.resolve();
  closeAll = () => (this.id === 'claude' ? closing() : Promise.resolve());
  async *start({ runId, threadId, prompt, unattended }: EngineRunRequest, signal: AbortSignal): AsyncIterable<EngineEvent> {
    const base = { runId, seq: 0 };
    const code = failing[this.id];
    if (code !== undefined) {
      yield { ...base, type: 'error', code, message: 'no', retryable: true };
      return;
    }
    ran.push({ engine: this.id, prompt, unattended: unattended === true });
    await Promise.resolve();
    for (const [start, act] of Object.entries(acts)) if (prompt.startsWith(start)) await act(threadId, signal);
    yield { ...base, type: 'result', status: signal.aborted ? 'cancelled' : 'completed' };
  }
}

function make(over: Partial<OrchestratorOptions> = {}): Orchestrator {
  const engines = Object.fromEntries(['claude', 'codex', 'copilot'].map((id) => [id, new Engine(id)]));
  return new Orchestrator({
    db,
    threads,
    engine: new EngineRouter({ defaultEngine: 'claude', engines }),
    onEvent: () => undefined,
    threadConfigFor: (id) => bots.threadConfig(id),
    threadChoiceFor: (id) => threads.choice(id),
    godMode: kit.god,
    ...over,
  });
}

beforeEach(() => {
  kit = new GodKit();
  ({ db, threads, bots } = kit);
  ran = [];
  acts = {};
  failing = {};
  closing = () => Promise.resolve();
  orchestrator = make();
  delegator = new Delegator({ db, threads, bots, orchestrator, pollMs: 5 });
  handoff = new Handoff({ db, threads, bots, orchestrator });
});
afterEach(() => db.close());

const chatOf = (name: string, engine: 'claude' | 'codex', fallbacks: { engine: 'claude' | 'codex'; model: string | null }[] = []): string => {
  const bot = bots.create({ name, avatar: 'sky', engine, fallbacks });
  return threads.create({ title: name, botId: bot.id }).id;
};
/** What the stored run rows say ran where, in order. */
const engines = (): string[] => ran.map((r) => r.engine);
const work = (threadId: string, presence?: 'here' | 'away', unattended = presence === 'away'): Promise<unknown> =>
  orchestrator.send({ threadId, text: 'boss work', unattended, ...(presence && { presence }) }).done;

describe('a routine, with nobody there', () => {
  it('holds back a helper on an engine that may not work alone, and one that may has its messages held', async () => {
    const boss = chatOf('Boss', 'claude');
    chatOf('Coder', 'codex');
    let said: unknown;
    acts['boss work'] = async (threadId) => {
      const { tasks } = await delegator.run({ threadId, tasks: [{ title: 'Code', prompt: 'code it', bot: 'Coder' }, { title: 'Mail', prompt: 'mail it' }] });
      said = tasks.map((t) => [t.title, t.status, t.reply.includes('nobody is at the computer')]);
    };
    await work(boss, 'away');
    expect(said).toEqual([
      ['Code', 'error', true],
      ['Mail', 'done', false],
    ]);
    expect(ran).toEqual([
      { engine: 'claude', prompt: 'boss work', unattended: true },
      { engine: 'claude', prompt: 'mail it', unattended: true },
    ]);
  });

  it('reaches the helper of a helper', async () => {
    const boss = chatOf('Boss', 'claude');
    chatOf('Coder', 'codex');
    acts['boss work'] = (threadId) => delegator.run({ threadId, tasks: [{ title: 'Part', prompt: 'split it' }] });
    acts['split it'] = (threadId) => delegator.run({ threadId, tasks: [{ title: 'Code', prompt: 'code it', bot: 'Coder' }, { title: 'Mail', prompt: 'mail it' }] });
    await work(boss, 'away');
    expect(ran.map((r) => [r.engine, r.prompt, r.unattended])).toEqual([
      ['claude', 'boss work', true],
      ['claude', 'split it', true],
      ['claude', 'mail it', true],
    ]);
  });

  it('reaches a bot it hands the task to, and the helpers of that bot once the routine is over', async () => {
    const boss = chatOf('Boss', 'claude');
    chatOf('Coder', 'codex');
    chatOf('Writer', 'claude');
    const refusals: string[] = [];
    let release: () => void = () => undefined;
    const over = new Promise<void>((resolve) => (release = resolve));
    let handed = '';
    acts['boss work'] = (threadId) => {
      try {
        handoff.run({ threadId, brief: { to: 'Coder', title: 'Code', goal: 'Do it' } });
      } catch (error) {
        refusals.push((error as { code: string }).code);
      }
      handed = handoff.run({ threadId, brief: { to: 'Writer', title: 'Write', goal: 'Do it' } }).threadId;
      return Promise.resolve();
    };
    acts['Boss handed you'] = async (threadId) => {
      await over;
      await delegator.run({ threadId, tasks: [{ title: 'Mail', prompt: 'mail it' }] });
    };
    await work(boss, 'away');
    release();
    await orchestrator.idle(handed);
    expect(refusals).toEqual(['NEEDS_YOU']);
    // Nothing of the refused handoff is left behind.
    expect(threads.list().map((t) => t.title)).not.toContain('Code');
    expect(ran.map((r) => [r.engine, r.unattended])).toEqual([
      ['claude', true],
      ['claude', true],
      ['claude', true],
    ]);
  });

  it('takes the first backup that may work alone, from the start and when one takes over', async () => {
    const boss = chatOf('Boss', 'claude');
    chatOf('Coder', 'codex', [{ engine: 'claude', model: null }]);
    acts['boss work'] = (threadId) => delegator.run({ threadId, tasks: [{ title: 'Code', prompt: 'code it', bot: 'Coder' }] });
    await work(boss, 'away');
    expect(engines()).toEqual(['claude', 'claude']);
    const why = db.prepare("SELECT engine, why_json FROM run WHERE why_json IS NOT NULL").get() as { engine: string; why_json: string };
    expect([why.engine, JSON.parse(why.why_json)]).toEqual(['claude', { code: 'backup', detail: 'codex ENGINE_NOT_UNATTENDED' }]);

    // A backup that may not is passed over when the bot's own engine fails.
    ran.length = 0;
    acts = {};
    failing = { claude: 'NETWORK' };
    const alone = chatOf('Alone', 'claude', [{ engine: 'codex', model: null }]);
    await expect(work(alone, 'away')).resolves.toBe('error');
    expect(ran).toEqual([]);
    await expect(work(alone, 'here')).resolves.toBe('done');
    expect(engines()).toEqual(['codex']);
  });

  it('leaves a bot of a room out that may not work alone', async () => {
    const rooms = new RoomStore(db);
    const lead = bots.create({ name: 'Lead', avatar: 'sky', engine: 'codex' });
    const other = bots.create({ name: 'Other', avatar: 'sky', engine: 'claude' });
    const room = rooms.create({ name: 'Room', leadBotId: lead.id, memberIds: [lead.id, other.id] });
    const threadId = threads.create({ title: 'Room', roomId: room.id }).id;
    orchestrator = make({ roomFor: (id) => rooms.routing(id) });
    await orchestrator.send({ threadId, text: '@Lead @Other go', presence: 'away' }).done;
    expect(engines()).toEqual(['claude']);
    ran.length = 0;
    expect(() => orchestrator.send({ threadId, text: '@Lead go', presence: 'away' })).toThrow(EngineNeedsYouError);
    await orchestrator.send({ threadId, text: '@Lead @Other go', presence: 'here' }).done;
    expect(engines()).toEqual(['codex', 'claude']);
  });

  it('the person can write to any of its chats, on any engine', async () => {
    const chat = chatOf('Coder', 'codex');
    expect(() => orchestrator.send({ threadId: chat, text: 'go', presence: 'away' })).toThrow(EngineNeedsYouError);
    // Nothing was written, and nobody is said to be away any more.
    expect(threads.get(chat)).toMatchObject({ messages: [] });
    await work(chat);
    expect(ran).toEqual([{ engine: 'codex', prompt: 'boss work', unattended: false }]);
  });
});

describe('God mode, with nobody there for longer than the attended time', () => {
  it('starts nothing on an engine that may not work alone, in the chat, a helper or a handoff, whatever its model is now', async () => {
    const boss = chatOf('Boss', 'claude', [{ engine: 'codex', model: null }]);
    chatOf('Coder', 'codex');
    kit.on(boss, { minutes: 720 });
    const said: unknown[] = [];
    acts['boss work'] = async (threadId) => {
      const { tasks } = await delegator.run({ threadId, tasks: [{ title: 'Code', prompt: 'code it', bot: 'Coder' }] });
      said.push(tasks[0]?.status);
    };
    await work(boss);
    kit.now = START + 5 * HOUR;
    await work(boss);
    expect(said).toEqual(['done', 'error']);
    expect(engines()).toEqual(['claude', 'codex', 'claude']);

    // The person changed the chat's engine after God mode was turned on.
    threads.setChoice(boss, { engine: 'codex', model: null, fallbacks: [] });
    orchestrator.forgetThread(boss);
    expect(() => orchestrator.send({ threadId: boss, text: 'go on' })).toThrow(EngineNeedsYouError);
    // A message from the phone or Telegram runs, but puts nobody at the computer.
    await expect(orchestrator.send({ threadId: boss, text: 'and now', unattended: true, presence: 'here' }).done).resolves.toBe('done');
    expect(() => orchestrator.send({ threadId: boss, text: 'go on' })).toThrow(EngineNeedsYouError);
    // One they write here does: their helpers may work again, and so may what comes after.
    await work(boss, 'here');
    expect(said.at(-1)).toBe('done');
    await expect(orchestrator.send({ threadId: boss, text: 'go on' }).done).resolves.toBe('done');
  });

  it('a turn that began with the person there does not end on a backup that needs them', async () => {
    const boss = chatOf('Boss', 'claude', [{ engine: 'codex', model: null }]);
    kit.on(boss, { minutes: 720 });
    failing = { claude: 'RATE_LIMITED' };
    await work(boss);
    expect(engines()).toEqual(['codex']);
    kit.now = START + 5 * HOUR;
    await expect(work(boss)).resolves.toBe('error');
    expect(engines()).toEqual(['codex']);
  });
});

describe('Stop all', () => {
  it('starts none of the helpers that waited, although the engine is still closing', async () => {
    const boss = chatOf('Boss', 'claude');
    const gone = new AbortController();
    closing = () => new Promise((resolve) => setTimeout(() => (gone.abort(), resolve()), 50));
    let result: ReturnType<Delegator['run']> | undefined;
    acts['boss work'] = (threadId, signal) => {
      result = delegator.run({ threadId, tasks: ['one', 'two', 'three', 'four', 'five', 'six'].map((n) => ({ title: n, prompt: `part ${n}` })), signal: gone.signal });
      return new Promise((resolve) => signal.addEventListener('abort', resolve, { once: true }));
    };
    acts['part'] = (_threadId, signal) => new Promise((resolve) => signal.addEventListener('abort', resolve, { once: true }));
    const { done } = orchestrator.send({ threadId: boss, text: 'boss work' });
    await new Promise((resolve) => setTimeout(resolve, 20));
    const before = ran.length;
    expect(before).toBeGreaterThan(1);
    await orchestrator.stopAll();
    await done;
    expect((await result)?.tasks.every((t) => t.status === 'cancelled')).toBe(true);
    expect(ran).toHaveLength(before);
  });

  it('a stopped chat starts no helper and hands nothing on', async () => {
    const boss = chatOf('Boss', 'claude');
    chatOf('Coder', 'claude');
    const said: unknown[] = [];
    acts['boss work'] = async (threadId, signal) => {
      await new Promise((resolve) => signal.addEventListener('abort', resolve, { once: true }));
      const { tasks } = await delegator.run({ threadId, tasks: [{ title: 'Late', prompt: 'late' }] });
      said.push(tasks[0]?.status);
      try {
        handoff.run({ threadId, brief: { to: 'Coder', title: 'Late', goal: 'Do it' } });
      } catch (error) {
        said.push((error as { code: string }).code);
      }
    };
    const { done } = orchestrator.send({ threadId: boss, text: 'boss work' });
    await new Promise((resolve) => setTimeout(resolve, 10));
    orchestrator.cancelThread(boss);
    await done;
    expect(said).toEqual(['cancelled', 'NOT_STARTED']);
    expect(ran).toHaveLength(1);
    expect(orchestrator.whileBusy(boss)).toBeNull();
  });
});

describe('a goal in God mode, after the attended time', () => {
  /** A goal on `engine`; five hours pass during its first step. */
  async function left(engine: 'codex' | 'claude', fallbacks: { engine: 'claude' | 'codex'; model: string | null }[]) {
    let off = 0;
    const kit: JobKit = new JobKit((turn) => {
      if (turn.step === null) return fence('plan', ['a', 'b'].map((title) => ({ title, evidence: { kind: 'file', path: `${title}.md` } })));
      off = 5 * HOUR;
      kit.write(turn.step === 0 ? 'a.md' : 'b.md');
      return DONE;
    });
    const { bots, db, threads } = kit.god;
    const chat = threads.create({ title: 'Goal', botId: bots.create({ name: 'Coder', avatar: 'sky', engine, fallbacks }).id }).id;
    const god = kit.god.start({ now: () => Date.now() + off });
    const player = (id: string): EngineAdapter => ({ id, detect: () => kit.player.detect(), send: (run, input) => kit.player.send(run, input), start: (request) => kit.player.start(request) });
    const orchestrator = new Orchestrator({
      db,
      threads,
      engine: new EngineRouter({ defaultEngine: 'claude', engines: { claude: player('claude'), codex: player('codex') } }),
      onEvent: () => undefined,
      godMode: god,
      threadConfigFor: (id) => bots.threadConfig(id),
    });
    Object.assign(kit, { chat, orchestrator });
    kit.start();
    const { id, session } = await kit.carry('x', { on: { minutes: 720 } });
    const engines = (db.prepare('SELECT engine FROM run ORDER BY rowid').all() as { engine: string }[]).map((r) => r.engine);
    return { kit, id, session, god, engines };
  }

  it('the next step goes to a backup that may work alone', async () => {
    const { kit, id, engines } = await left('codex', [{ engine: 'claude', model: null }]);
    expect(kit.job(id).status).toBe('done');
    expect(engines).toEqual(['codex', 'codex', 'claude']);
  });

  it('with none the step waits in the report, until the person answers it at the computer', async () => {
    const { kit, id, session, god, engines } = await left('codex', []);
    expect(engines).toEqual(['codex', 'codex']);
    expect(kit.job(id)).toMatchObject({ status: 'blocked', block: { kind: 'parked' } });
    expect(kit.step(id, 1).parked).toMatchObject({ kind: 'decision', text: expect.stringContaining('needs you at the computer') as string });
    const waiting = () => kit.god.store.pending(session).filter((e) => e.answer === null);
    // An answer from the phone puts nobody at the computer: it waits again.
    const [first] = waiting();
    expect(kit.runner.answerEntry(first?.id ?? '', 'done')).toBe(true);
    await kit.runner.idle();
    expect(kit.job(id).status).toBe('blocked');
    const [second] = waiting();
    god.here(kit.chat);
    expect(kit.runner.answerEntry(second?.id ?? '', 'done')).toBe(true);
    await kit.runner.idle();
    expect(kit.job(id).status).toBe('done');
  });
});

describe('a message the person writes while the reply is at work, after the attended time', () => {
  const HOURS_5 = 5 * HOUR;
  /** Runs `meanwhile` while the first reply works, 5 hours into God mode. */
  const during = async (engine: 'claude' | 'codex', meanwhile: (threadId: string) => unknown): Promise<string> => {
    orchestrator = make({ queue: new QueuedMessages(db) });
    const chat = chatOf('Coder', engine);
    kit.on(chat, { minutes: 720 });
    acts['boss work'] = async (threadId) => {
      kit.now = START + HOURS_5;
      await meanwhile(threadId);
    };
    await work(chat, 'here');
    await orchestrator.idle(chat);
    return chat;
  };

  it.each(['queueMessage', 'steer'] as const)('goes out when the reply is done: %s', async (how) => {
    const chat = await during('codex', async (id) => {
      const { queued } = await orchestrator[how](id, 'my own words');
      // The fake engine takes a note itself: what it did not take is what this is about.
      if (how === 'steer' && queued.length === 0) orchestrator.queueMessage(id, 'my own words');
    });
    expect(ran.map((r) => r.prompt)).toEqual(['boss work', 'my own words']);
    expect(orchestrator.queuedMessages(chat)).toEqual([]);
  });

  it('one that is still refused says why, until it goes', async () => {
    const chat = await during('codex', (id) => {
      orchestrator.queueMessage(id, 'my own words');
      orchestrator.queueMessage(id, 'and more');
      // The person left, and the reply went on for hours.
      kit.now += HOURS_5;
    });
    expect(ran).toHaveLength(1);
    expect(orchestrator.queuedMessages(chat)).toEqual([
      expect.objectContaining({ text: 'my own words', refused: 'needs_you' }),
      expect.not.objectContaining({ refused: expect.anything() as unknown }),
    ]);
    const [first] = orchestrator.queuedMessages(chat);
    orchestrator.editQueued(chat, first?.id ?? '', 'my better words');
    expect(orchestrator.queuedMessages(chat)[0]).toMatchObject({ text: 'my better words', refused: 'needs_you' });
    await orchestrator.sendQueued(chat)?.done;
    await orchestrator.idle(chat);
    expect(ran.map((r) => r.prompt)).toEqual(['boss work', 'my better words', 'and more']);
    expect(orchestrator.queuedMessages(chat)).toEqual([]);
  });
});
