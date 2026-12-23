/**
 * P7-B1 "edit from here": a new chat with the messages before one of the person's own, then the
 * new words sent in it. The original chat stays as it was; outside-text marks carry over.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { DatabaseSync } from 'node:sqlite';
import type { EngineEvent, EngineEventBody, RunEventPayload } from '@majarra/shared';
import { FakeEngine, type FakeScript, type FakeStep } from '../../src/engines/fake-engine.js';
import type { EngineAdapter, EngineRunRequest } from '../../src/engines/types.js';
import { Orchestrator } from '../../src/orchestrator/orchestrator.js';
import {
  BotStore,
  RoomStore,
  ThreadForkError,
  ThreadNotFoundError,
  ThreadStore,
  openDatabase,
  runMigrations,
} from '../../src/store/index.js';

const emit = (event: EngineEventBody): FakeStep => ({ kind: 'emit', event });
const done = emit({ type: 'result', status: 'completed' });

const SCRIPTS: Record<string, FakeScript> = {
  'script-medium': [
    emit({ type: 'tool_call', toolCallId: 'todo', name: 'TodoWrite', input: { todos: [] } }),
    {
      kind: 'approval',
      request: { type: 'approval_request', approvalId: 'ap-todo', toolCallId: 'todo', tool: 'TodoWrite', summary: 'TodoWrite', risk: 'medium' },
      approved: [{ kind: 'tool_result', toolCallId: 'todo', status: 'done' }],
      denied: [],
    },
    done,
  ],
};

class ScriptedEngine implements EngineAdapter {
  readonly id = 'scripted';
  readonly runs: EngineRunRequest[] = [];
  readonly #inner = new FakeEngine({ scripts: SCRIPTS });
  detect = (): ReturnType<FakeEngine['detect']> => this.#inner.detect();
  send = (runId: string, input: Parameters<FakeEngine['send']>[1]): Promise<void> => this.#inner.send(runId, input);
  start(request: EngineRunRequest, signal: AbortSignal): AsyncIterable<EngineEvent> {
    this.runs.push(request);
    const key = Object.keys(SCRIPTS).find((k) => request.prompt.startsWith(k)) ?? 'plain';
    return this.#inner.start({ ...request, prompt: key }, signal);
  }
}

function fixedClock(start = Date.UTC(2026, 11, 12, 9, 0, 0)) {
  let t = start;
  return () => new Date((t += 1_000));
}

let db: DatabaseSync;
let clock: () => Date;
let threads: ThreadStore;
let bots: BotStore;
let pushed: RunEventPayload[];
let engine: ScriptedEngine;

beforeEach(() => {
  db = openDatabase(':memory:');
  runMigrations(db);
  clock = fixedClock();
  threads = new ThreadStore(db, { now: clock });
  bots = new BotStore(db);
  pushed = [];
  engine = new ScriptedEngine();
});
afterEach(() => db.close());

const make = (extra: Partial<ConstructorParameters<typeof Orchestrator>[0]> = {}): Orchestrator =>
  new Orchestrator({
    db,
    threads,
    engine,
    onEvent: (p) => pushed.push(p),
    threadConfigFor: (id) => bots.threadConfig(id),
    threadChoiceFor: (id) => threads.choice(id),
    ...extra,
  });

const marked = (threadId: string): string | null =>
  (db.prepare('SELECT untrusted_at FROM thread WHERE id = ?').get(threadId) as { untrusted_at: string | null }).untrusted_at;

/** A thread of three turns, written straight to the store: user, reply, user, reply, user. */
function threeTurns(botId?: string) {
  const thread = threads.create({ title: 'Launch plan', ...(botId && { botId }), mode: 'ask_risky' });
  const say = (role: 'user' | 'assistant', text: string) => {
    if (role === 'user') return threads.send({ threadId: thread.id, text }).id;
    const id = crypto.randomUUID();
    db.prepare("INSERT INTO message (id, thread_id, role, text, created_at) VALUES (?, ?, 'assistant', ?, ?)").run(
      id,
      thread.id,
      text,
      clock().toISOString(),
    );
    return id;
  };
  const u1 = say('user', 'First');
  say('assistant', 'First reply');
  const u2 = say('user', 'Second');
  say('assistant', 'Second reply');
  const u3 = say('user', 'Third');
  return { thread, u1, u2, u3 };
}

describe('ThreadStore.fork', () => {
  it('a chat that used a web or connector tool gives its copy the outside-content mark', () => {
    const { thread, u2 } = threeTurns();
    db.prepare("INSERT INTO run (id, thread_id, engine, status, started_at) VALUES ('web-run', ?, 'fake', 'done', 'x')").run(thread.id);
    db.prepare(
      "INSERT INTO tool_run (id, run_id, tool, status, created_at, updated_at) VALUES ('web-tool', 'web-run', 'WebFetch', 'done', 'x', 'x')",
    ).run();
    const copy = threads.fork({ threadId: thread.id, beforeMessageId: u2 });
    const row = db.prepare('SELECT untrusted_at FROM thread WHERE id = ?').get(copy.id) as { untrusted_at: string | null };
    expect(row.untrusted_at).not.toBeNull();
  });

  it('a denied web tool does not mark the copy', () => {
    const { thread, u2 } = threeTurns();
    db.prepare("INSERT INTO run (id, thread_id, engine, status, started_at) VALUES ('web-run', ?, 'fake', 'done', 'x')").run(thread.id);
    db.prepare(
      "INSERT INTO tool_run (id, run_id, tool, status, created_at, updated_at) VALUES ('web-tool', 'web-run', 'WebFetch', 'denied', 'x', 'x')",
    ).run();
    const copy = threads.fork({ threadId: thread.id, beforeMessageId: u2 });
    const row = db.prepare('SELECT untrusted_at FROM thread WHERE id = ?').get(copy.id) as { untrusted_at: string | null };
    expect(row.untrusted_at).toBeNull();
  });

  it('copies only the messages before the chosen one, in order, into a new chat', () => {
    const { thread, u2 } = threeTurns();
    const fork = threads.fork({ threadId: thread.id, beforeMessageId: u2 });
    expect(fork.id).not.toBe(thread.id);
    expect(fork.title).toBe('Launch plan');
    const copied = threads.get(fork.id)?.messages ?? [];
    expect(copied.map((m) => [m.role, m.text])).toEqual([
      ['user', 'First'],
      ['assistant', 'First reply'],
    ]);
    const originalIds = new Set(threads.get(thread.id)?.messages.map((m) => m.id));
    expect(copied.some((m) => originalIds.has(m.id))).toBe(false);
    // The original chat is untouched, and the copy keeps the chat's own pick.
    expect(threads.get(thread.id)?.messages).toHaveLength(5);
    expect(threads.choice(fork.id)).toEqual({ mode: 'ask_risky' });
  });

  it('from the first message, the copy starts empty', () => {
    const { thread, u1 } = threeTurns();
    const fork = threads.fork({ threadId: thread.id, beforeMessageId: u1 });
    expect(threads.get(fork.id)?.messages).toEqual([]);
  });

  it('refuses a reply, a message of another chat, an unknown chat, a room, and a gone bot', () => {
    const { thread } = threeTurns();
    const other = threeTurns();
    const reply = threads.get(thread.id)?.messages.find((m) => m.role === 'assistant')?.id ?? '';
    const code = (f: () => unknown) => {
      try {
        f();
      } catch (error) {
        return error instanceof ThreadForkError ? error.code : (error as Error).name;
      }
      return 'none';
    };
    expect(code(() => threads.fork({ threadId: thread.id, beforeMessageId: reply }))).toBe('MESSAGE_NOT_FOUND');
    expect(code(() => threads.fork({ threadId: thread.id, beforeMessageId: other.u2 }))).toBe('MESSAGE_NOT_FOUND');
    expect(() => threads.fork({ threadId: crypto.randomUUID(), beforeMessageId: other.u2 })).toThrow(ThreadNotFoundError);

    const rooms = new RoomStore(db);
    const lead = bots.create({ name: 'Lead', avatar: 'sky' }).id;
    const room = rooms.create({ name: 'R', memberIds: [lead], leadBotId: lead });
    const inRoom = threads.create({ title: 'r', roomId: room.id });
    const m = threads.send({ threadId: inRoom.id, text: 'x' }).id;
    expect(code(() => threads.fork({ threadId: inRoom.id, beforeMessageId: m }))).toBe('ROOM');

    const botId = bots.create({ name: 'Gone', avatar: 'sky' }).id;
    const withBot = threeTurns(botId);
    bots.delete(botId);
    expect(code(() => threads.fork({ threadId: withBot.thread.id, beforeMessageId: withBot.u2 }))).toBe('BOT_GONE');
    // Nothing was written by any refusal.
    expect(threads.list()).toHaveLength(4);
  });

  it('a chat that carried outside text gives its copy the same mark', () => {
    const { thread, u3 } = threeTurns();
    expect(threads.fork({ threadId: thread.id, beforeMessageId: u3 }).id).toBeTruthy();
    expect(marked(threads.fork({ threadId: thread.id, beforeMessageId: u3 }).id)).toBeNull();
    threads.markUntrusted(thread.id);
    expect(marked(threads.fork({ threadId: thread.id, beforeMessageId: u3 }).id)).not.toBeNull();
  });
});

describe('Orchestrator.fork', () => {
  it('sends the new words in the copy, with the copied turns as history', async () => {
    const { thread, u3 } = threeTurns();
    const started = make().fork({ threadId: thread.id, messageId: u3, text: 'Third, reworded' });
    await expect(started.done).resolves.toBe('done');
    expect(started.thread.id).not.toBe(thread.id);
    const after = threads.get(started.thread.id)?.messages ?? [];
    expect(after.map((m) => m.text).slice(0, 5)).toEqual(['First', 'First reply', 'Second', 'Second reply', 'Third, reworded']);
    expect(started.message.text).toBe('Third, reworded');
    expect(engine.runs[0]?.history?.map((h) => h.text)).toEqual(['First', 'First reply', 'Second', 'Second reply']);
    expect(threads.get(thread.id)?.messages.at(-1)?.text).toBe('Third');
  });

  it('a copy of a tainted chat starts tainted: even a just_do_it bot asks', async () => {
    const botId = bots.create({ name: 'Doer', avatar: 'sky', approvalLevel: 'just_do_it' }).id;
    const { thread, u2 } = threeTurns(botId);
    threads.markUntrusted(thread.id);
    const orch = make();
    const started = orch.fork({ threadId: thread.id, messageId: u2, text: 'script-medium' });
    for (let i = 0; i < 400 && !pushed.some((p) => p.event.type === 'approval_request'); i += 1) {
      await new Promise((r) => setTimeout(r, 5));
    }
    expect(pushed.some((p) => p.event.type === 'approval_request' && p.event.runId === started.runId)).toBe(true);
    orch.cancel(started.runId);
    await started.done;
  });

  it('a refused send takes the copy back and leaves the original as it was', () => {
    const { thread, u2 } = threeTurns();
    const orch = make({ caps: { capsFor: () => [{ scope: 'room', scopeId: 'r', capUsd: 1, spentUsd: 1 }], runCostUsd: () => 0 } });
    expect(() => orch.fork({ threadId: thread.id, messageId: u2, text: 'Again' })).toThrow();
    expect(threads.list().map((t) => t.id)).toEqual([thread.id]);
    expect(threads.get(thread.id)?.messages).toHaveLength(5);
  });
});
